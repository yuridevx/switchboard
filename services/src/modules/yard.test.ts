// Эталоны Верфи на записях и часах: ход дела от заведения до присмотра, руки, приёмка, сводки ведущим, уход работницы. Номера — дизайна page/d-workshop-lead.
// чьё: 1, 2, 11 — слово владельца; 6, 10 — факт; остальное — дизайн, принятый словом «делай».
import { afterEach, describe, expect, it, vi } from "vitest";
import { apply, DAY, HOUR, later, measured, MIN, moored, number, session, serial, type Site, YURI } from "../../test/yard.ts";

const W = "site-y1@laptop";
afterEach(() => vi.useRealTimers());
describe("дело от начала до конца", () => {
  it("завели — открыт работник с делом и под ведущей; сдал — готово, и он ушёл; дело за сессией не числится", async () => {
    const x = await moored();
    const id = await x.does("root@laptop", { do: "case", title: "Герой застревает у столба", gist: "Стоит и бьёт воздух" });
    expect(id).toBe("site-y1");
    await x.run();
    const [open] = x.sent("role.wake");
    expect(open).toMatchObject({ to: "@laptop", name: "site-y1", ticket: "site-y1", from: ".yard", spec: { name: "site-y1", project: "site", cwd: "~/work/site", key: "claude", model: "claude-opus-5-6", title: "работник: Герой застревает у столба", under: serial(1) } });
    expect(open!.text).toContain("Герой застревает у столба");
    expect(open!.text).toContain('yard_do {do: "done", ticket: "site-y1"');
    expect(await x.get(id)).toMatchObject({ state: "go", stage: "work", who: W, tasks: [{ kind: "do", who: W }] });
    // повтор прохода второй сессии и второго ввода не даёт
    await x.run(Date.now() + 11 * MIN);
    expect(x.sent("role.wake")).toHaveLength(1);
    await x.does(W, { do: "done", ticket: id, line: "обходит столб", links: [] });
    await x.run();
    expect(await x.get(id)).toMatchObject({ state: "over", step: "сделано", end: "done" });
    await x.run(Date.now() + 20 * MIN);
    expect(x.row(W)).toBeUndefined();
  });

  it("эталоны 2, 3 и 5 · строки по порядку; «нет» приёмки — той же сессии новая задача; третье «нет» — ведущей; решила — счёт новый", async () => {
    const x = await moored({ ready: [{ text: "в стволе", ask: "pr", code: true }, { text: "0 блокеров", ask: "session", code: true }], judge: { key: "openai", model: "gpt-6.2-astra" } });
    const id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    // правка не названа, а строки о ней есть — отказ; сказал «правки не было» — их не спрашивают
    expect(await x.act(W, { do: "done", ticket: id, line: "готово" })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("links: []") });
    x.prs.set(7, () => ({ state: "open", merged: false }));
    await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7"] });
    await x.run();
    expect(await x.get(id)).toMatchObject({ state: "wait", stage: "judge", ready: [{ text: "в стволе", word: "early", note: "team/site#7: открыт" }, { text: "0 блокеров" }] });
    expect(x.sent("role.wake").some((f) => f.name!.includes("judge"))).toBe(false);
    x.prs.set(7, () => ({ state: "closed", merged: true, merged_at: new Date().toISOString() }));
    await x.run(Date.now() + 31 * MIN);
    const J = "site-y1-judge@laptop";
    expect(x.sent("role.wake").at(-1)).toMatchObject({ name: "site-y1-judge", spec: { key: "openai", model: "gpt-6.2-astra" } });
    for (const n of [1, 2]) {
      await x.does(J, { do: "done", ticket: id, no: true, line: `блокер ${n}` });
      x.heard();
      await x.run();
      expect(x.heard()).toEqual([{ to: W, text: expect.stringContaining(`«нет»: блокер ${n}`) }]);
      await x.does(W, { do: "done", ticket: id, line: "исправил", links: ["team/site#7"] });
      await x.run();
      // чужая сессия та же и смотрит только свои замечания
      expect(x.heard()).toEqual([{ to: J, text: expect.stringContaining(`Смотри только это`) }]);
    }
    await x.does(J, { do: "done", ticket: id, no: true, line: "блокер 3" });
    x.heard();
    await x.run();
    expect(await x.get(id)).toMatchObject({ state: "stuck", stage: "judge" });
    expect(x.heard()).toEqual([{ to: "root@laptop", text: expect.stringContaining("круги вышли, строка «0 блокеров» — «нет»: блокер 3") }]);
    await x.does("root@laptop", { do: "task", ticket: id, title: "раздели правку на две" });
    await x.run();
    expect(x.heard()).toEqual([{ to: W, text: expect.stringContaining("Сейчас: раздели правку на две") }]);
    await x.does(W, { do: "done", ticket: id, line: "разделил", links: ["team/site#7"] });
    await x.run();
    await x.does(J, { do: "done", ticket: id });
    await x.run();
    expect(await x.get(id)).toMatchObject({ state: "over", end: "done" });
  });

  it("замысел раньше работы: его принимает названный, и только потом дело делают", async () => {
    const x = await moored();
    const id = await x.does("root@laptop", { do: "case", title: "Переписать обход", ready: [{ text: "замысел понятен", ask: "session", plan: true }] });
    await x.run();
    expect(x.heard()[0]!.text).toContain("Сейчас: напиши замысел");
    await x.does(W, { do: "done", ticket: id, line: "обойду справа" });
    await x.run();
    expect(x.heard()).toEqual([{ to: "site-y1-judge@laptop", text: expect.stringContaining("Прими замысел") }]);
    await x.does("site-y1-judge@laptop", { do: "done", ticket: id });
    await x.run();
    expect(x.heard()).toEqual([{ to: W, text: expect.stringContaining("Сейчас: сделай дело") }]);
    await x.does(W, { do: "done", ticket: id, line: "обошёл" });
    await x.run();
    expect(await x.get(id)).toMatchObject({ end: "done" });
  });
});

describe("числа и руки", () => {
  const def = {
    pace: { size: 2 }, tags: [{ name: "sekhema", place: "system/sekhema" }, { name: "maps", place: "system/maps" }], places: [{ path: "system", title: "Бот" }],
    numbers: { crash: number({ title: "Падения", tag: "sekhema", check: { at: "@laptop", run: "crash", for: "30s" } }), lost: number({ title: "Потери", tag: "maps", check: { at: "@laptop", run: "lost", for: "30s" } }), slow: number({ title: "Медленно", tag: "maps", check: { at: "@laptop", run: "slow", for: "30s" } }) },
  };
  it("эталоны 6 и 10 · красное число — дело, когда дошла рука; вернулось само — дела не было; ушло под присмотром — то же дело снова", async () => {
    const x = await moored(def), at = Date.now();
    // работницы всё это время при деле: уложенная за тишину руки не держала бы
    x.m.speed.turn = Infinity;
    let crash = "3";
    x.says.set("crash", () => crash).set("lost", () => "1").set("slow", () => "9");
    await x.run(at + HOUR + MIN);
    const cases = (await x.page()).cases;
    // рук две: первая по списку цель и следующая; третье красное ждёт без дела
    expect(cases.map((c) => [c.title, c.tag, c.state])).toEqual([["Падения", "sekhema", "go"], ["Потери", "maps", "go"]]);
    const id = cases[0]!.id;
    await x.does("site-y1@laptop", { do: "done", ticket: id, line: "починил" });
    // снимок старше сдачи — «рано»: данные ещё идут
    await x.run(at + HOUR + 2 * MIN);
    expect(await x.get(id)).toMatchObject({ state: "wait", ready: [{ word: "early" }] });
    crash = "0";
    await x.run(at + 2 * HOUR + 3 * MIN);
    expect(await x.get(id)).toMatchObject({ state: "watch", stage: "watch" });
    // освободилась рука — дошла до третьего
    expect((await x.page()).cases.map((c) => c.title)).toContain("Медленно");
    crash = "5";
    await x.run(at + 3 * HOUR + 4 * MIN);
    const again = await x.get(id);
    expect([again.state, again.lines.some((l) => l.text.includes("✕ Падения: = 0 — 5 при цели = 0"))]).toEqual(["next", true]);
    expect((await x.page()).cases.filter((c) => c.title === "Падения")).toHaveLength(1);
  });
  // чьё: стопы совета 1 янв. 2027 — дело числа минует замысел, а имя с большой буквы кладёт весь проект
  it("у дела от числа тот же ход, что у любого: есть строка замысла — с неё; имена чисел и проверок — любые, какие пускает определение", async () => {
    const x = await moored({ ready: [{ text: "замысел принят", ask: "human", plan: true }], checks: { Lint: { title: "Чисто", at: "@laptop", run: "lint", for: "30s" } }, numbers: { CI: number({ tag: "project" }) } });
    x.says.set("true", () => "1");
    await x.run(Date.now() + HOUR + MIN);
    expect(await x.get("y1")).toMatchObject({ state: "go", stage: "plan", ready: [{ plan: true }, { ask: "number:CI" }], tasks: [{ kind: "plan", text: "напиши замысел" }] });
    await x.does(W, { do: "done", ticket: "y1", line: "поправлю сборку" });
    await x.run();
    expect((await x.page()).asks).toMatchObject([{ id: "site-y1", text: "замысел принят", accept: true }]);
    const id = await x.does("root@laptop", { do: "case", title: "Прибрать", ready: [{ text: "чисто", ask: "check:Lint" }] });
    expect((await x.page()).cases.map((c) => c.id)).toEqual(expect.arrayContaining(["site-y1", id]));
  });
  it("эталон 17 · одно и то же у многих: рука берёт худшего, следующее дело — о следующем", async () => {
    const x = await moored({ pace: { size: 2 }, tags: [{ name: "bosses", pace: { size: 2 } }], numbers: { bosses: number({ title: "Побед", tag: "bosses", goal: "≥ 80 %", each: true, check: { at: "@laptop", run: "bosses", for: "30s" } }) } });
    x.says.set("bosses", () => "90 Гром\n12 Зарох\n40 Лич\n30 Старый кузнец");
    await x.run(Date.now() + HOUR + MIN);
    const page = await x.page();
    expect(page.cases.map((c) => c.title)).toEqual(["Побед · Зарох", "Побед · Старый кузнец"]);
    expect((await x.get("site-y1")).ready).toMatchObject([{ ask: "number:bosses/Зарох", text: "Побед · Зарох: ≥ 80 %" }]);
  });
  it("эталон 7 · о том же месте ради другой цели — дело отложено, а ведущую места спрашивают об одной причине", async () => {
    const road = { place: "system/walk" }, x = await moored({
      places: [{ path: "system", title: "Бот" }], tags: [{ name: "campaign", place: "system/campaign" }, { name: "sekhema", place: "system/sekhema" }, { name: "walk", place: "system/walk", lead: {} }],
      numbers: { a: number({ title: "Дорога кампании", tag: "campaign", ...road, check: { at: "@laptop", run: "a", for: "30s" } }), b: number({ title: "Дорога сехемы", tag: "sekhema", ...road, check: { at: "@laptop", run: "b", for: "30s" } }) },
    });
    x.says.set("a", () => "4").set("b", () => "4");
    await x.run(Date.now() + HOUR + MIN);
    expect((await x.page()).cases.map((c) => [c.title, c.state, c.step])).toEqual([["Дорога кампании", "go", "делает"], ["Дорога сехемы", "wait", "отложено"]]);
    expect(x.heard().find((h) => h.to === "walk@laptop" && h.text.includes("Одна причина"))).toBeTruthy();
  });
});

describe("ведущие и человек", () => {
  it("эталон 13 · без повода сводки нет; новое — раз; вставшее — раз в сутки, а через early — и ведущей выше", async () => {
    const x = await moored({ tags: [{ name: "road", lead: {} }] }), at = Date.now();
    // ведущую открыл проход: ей сказано, чем она занята
    expect(x.row("road@laptop")).toMatchObject({ by: ".yard", spec: { title: "ведущая: road" } });
    await x.run(at + 2 * HOUR);
    expect(x.heard()).toEqual([]);
    const id = await x.does("root@laptop", { do: "case", tag: "road", title: "Обойти столб" });
    await x.run(at + 2 * HOUR + MIN);
    await x.does(W, { do: "done", ticket: id, no: true, line: "нет доступа" });
    x.heard();
    await x.run(at + 3 * HOUR);
    const first = x.heard().filter((h) => h.to === "road@laptop");
    expect(first).toHaveLength(1);
    expect(first[0]!.text).toContain("вернулось без решения: нет доступа");
    await x.run(at + 5 * HOUR);
    expect(x.heard()).toEqual([]);
    await x.run(at + 28 * HOUR);
    const day = x.heard();
    expect(day.map((h) => h.to).sort()).toEqual(["road@laptop", "root@laptop"]);
    // повторить пора, а ведущая стоит: проход ждёт своего такта, а не зовёт себя без конца; запустили — слышит
    x.put("road@laptop", { state: "stopped", halt: { why: "stop", by: YURI } });
    await x.run(at + 60 * HOUR);
    expect(x.heard().map((h) => h.to)).toEqual(["root@laptop"]);
    x.put("road@laptop", { state: "idle", halt: undefined });
    await x.run(at + 61 * HOUR);
    expect(x.heard().map((h) => h.to)).toEqual(["road@laptop"]);
  });
  it("эталон 11 · час после слова человека: на 59-й минуте сводки нет, после 60-й — есть", async () => {
    const x = await moored(), at = Date.now(), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    x.put("root@laptop", { humanAt: at, spec: { ...x.row("root@laptop")!.spec, human: YURI } });
    await x.does(W, { do: "done", ticket: id, no: true, line: "нет доступа" });
    x.heard();
    await x.run(at + 59 * MIN);
    expect(x.heard().filter((h) => h.to === "root@laptop")).toEqual([]);
    await x.run(at + 61 * MIN);
    expect(x.heard().filter((h) => h.to === "root@laptop")).toHaveLength(1);
  });
  // чьё: факт 2 янв. 2027 — у «Постоянных бонусов» POE2 не было ни одного дела, и узнали об этом только из разбора (y93)
  it("цель вне меры без единого дела: слышит ближайшая ведущая, через early — та, что выше, и это видно в чтении; завели дело или поставили на паузу — тихо", async () => {
    const pace = { early: "3h" }, tags = [{ name: "road", place: "s/road", lead: {} }, { name: "bonus", title: "Бонусы", place: "s/road/bonus" }], numbers = { bonus: number({ tag: "bonus", main: true, goal: "≥ 60 %", every: "10m", check: { at: "@laptop", run: "bonus", for: "30s" } }) };
    const x = await moored({ pace, tags, numbers }), state = async () => (await x.page()).goals.find((g) => g.tag === "bonus")!.state, heard = () => x.heard().filter((h) => h.text.includes("«Бонусы» вне меры")).map((h) => h.to);
    x.says.set("bonus", () => "40");
    await later(x, 11 * MIN);
    const first = x.heard().filter((h) => h.text.includes("Сводка"));
    expect(first).toEqual([{ to: "road@laptop", text: expect.stringContaining("«Бонусы» вне меры (40 при ≥ 60 %), а дел нет") }]);
    expect([await state(), x.need<{ goals: object[] }>(await x.as("road@laptop", "yard.get", { tag: "road" })).goals]).toEqual(["idle", expect.arrayContaining([expect.objectContaining({ tag: "bonus", state: "idle" })])]);
    expect((await x.page()).cases).toEqual([]);
    await later(x, 2 * HOUR);
    expect(heard()).toEqual([]);
    await later(x, 2 * HOUR);
    expect(heard()).toEqual(["root@laptop"]);
    // новое в цели без своей ведущей слышит та же, что выше
    const id = await x.does("root@laptop", { do: "case", tag: "bonus", title: "Взять бонусы" });
    await later(x, HOUR);
    const said = x.heard();
    expect([await state(), said.filter((h) => h.text.includes("вне меры")), said.filter((h) => h.text.includes("Новое") && h.text.includes("Взять бонусы")).map((h) => h.to)]).toEqual(["go", [], ["road@laptop"]]);
    x.need(await x.as("road@laptop", "yard.do", { do: "drop", ticket: id, line: "не нужно" }));
    await apply(x, { pace, tags: [tags[0], { ...tags[1], pace: { size: 0 } }], numbers });
    x.heard();
    await later(x, DAY);
    expect([await state(), heard()]).toEqual(["paused", []]);
  });
  it("красному числу цели дело завёл этот же проход — ведущей о пустой цели не говорят; чинят цель под ней — не пуста и верхняя", async () => {
    const main = (tag: string, run: string) => number({ tag, main: true, every: "10m", check: { at: "@laptop", run, for: "30s" } });
    const x = await moored({ tags: [{ name: "road", place: "s/road", lead: {} }, { name: "bonus", place: "s/road/bonus", lead: {} }], numbers: { top: main("road", "top"), low: main("bonus", "low"), cell: number({ tag: "bonus", every: "10m", check: { at: "@laptop", run: "cell", for: "30s" } }) } });
    for (const run of ["top", "low", "cell"]) x.says.set(run, () => "3");
    await measured(x);
    expect([x.heard().filter((h) => h.text.includes("вне меры")), (await x.page()).goals.map((g) => [g.tag, g.state])]).toEqual([[], [["project", "go"], ["road", "go"], ["bonus", "go"]]]);
  });
  // чьё: приёмка y93, 2 янв. 2027 — обе цели назвали пустыми: одной дело заведёт сама Верфь, о другой ведущая уже решила
  it("красное число ждёт руки в очереди или пауза у цели выше — пустой цель не зовут", async () => {
    const check = (run: string) => ({ every: "10m", check: { at: "@laptop", run, for: "30s" } }), pair = (tag: string) => ({ [`${tag}-main`]: number({ tag, main: true, ...check("red") }), [`${tag}-cell`]: number({ tag, ...check("red") }) });
    const x = await moored({ pace: { size: 1, early: "3h" }, tags: [{ name: "a", place: "s/a" }, { name: "b", place: "s/b" }, { name: "road", place: "s/road", lead: {}, pace: { size: 0 } }, { name: "bonus", place: "s/road/bonus" }], numbers: { ...pair("a"), ...pair("b"), bonus: number({ tag: "bonus", main: true, ...check("red") }) } });
    x.says.set("red", () => "3");
    await measured(x);
    const goals = Object.fromEntries((await x.page()).goals.map((g) => [g.tag, [g.state, g.queue]]));
    expect(goals).toMatchObject({ a: ["go", undefined], b: ["waits", 1], bonus: ["waits", undefined] });
    await later(x, 4 * HOUR);
    await later(x, DAY);
    expect(x.heard().filter((h) => h.text.includes("вне меры"))).toEqual([]);
  });
  it("дело человека идёт первым; человек принимает целиком, не дожидаясь строк", async () => {
    const x = await moored({ pace: { size: 1 } });
    await x.does("root@laptop", { do: "case", title: "Первое по счёту" });
    const mine = x.need<{ id: string }>(await x.s.ask("yard.do", { project: "site", do: "case", title: "Моё" })).id;
    await x.run();
    expect(x.sent("role.wake").map((f) => f.name).filter((n) => n !== "root")).toEqual([mine]);
    x.need(await x.answers(mine, "вижу, хорошо", { all: true }));
    expect(await x.get(mine)).toMatchObject({ end: "done" });
  });
});

// чьё: стоп совета 1 янв. 2027 — уборка смотрела только на открытую задачу самой сессии
describe("дело кончено, а работница ещё нужна", () => {
  /** Дело кончено человеком через минуту после начала; before — что работница успела до того. */
  async function ended(before: (x: Site) => Promise<unknown>, sessions = [session("helper@laptop", 6)]) {
    const x = await moored({}, sessions), at = Date.now(), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    const got = await before(x);
    x.need(await x.answers(id, "ок", { all: true }));
    await x.run(at + 20 * MIN);
    return { x, at, got: got as string };
  }
  it("остановил её человек — не убрана ни сразу, ни через час: это его решение", async () => {
    const { x, at } = await ended(async (y) => y.put(W, { state: "stopped", halt: { why: "stop", by: YURI } }));
    expect(x.row(W)?.state).toBe("stopped");
    await x.run(at + 3 * HOUR);
    expect(x.row(W)?.state).toBe("stopped");
  });
  it("ждёт ответа на поручение — уложена, а не убрана; ответ получила — ушла", async () => {
    const { x, at, got } = await ended((y) => y.does(W, { do: "task", to: "helper@laptop", title: "Посчитай прогоны" }));
    expect(x.row(W)?.state).toBe("idle");
    await x.run(at + 90 * MIN);
    expect(x.row(W)?.state).toBe("stopped");
    await x.does("helper@laptop", { do: "done", ticket: got, line: "42 прогона" });
    x.heard();
    await x.run(at + 91 * MIN);
    expect([x.row(W)?.state, x.heard()]).toEqual(["idle", [{ to: W, text: expect.stringContaining("42 прогона") }]]);
    await x.run(at + 102 * MIN);
    expect(x.row(W)).toBeUndefined();
  });
  // чьё: случайная проба 1 янв. 2027 — убирали тем же проходом, каким приходил час, и говорить было уже некому
  it.each([["свой час", { to: W, title: "проверить выкладку", in: "3h", or: "проверю выкладку" }, "час пришёл: проверю выкладку"], ["молчание человека", { to: "human", title: "Стереть старое?", in: "3h", or: "не стираю" }, "человек не возразил"]])("ждёт: %s — сначала ей скажут, потом она уйдёт", async (_what, ask, words) => {
    const { x, at } = await ended((y) => y.does(W, { do: "task", ...ask }));
    await x.run(at + 2 * HOUR);
    expect(x.row(W)?.state).toBe("stopped");
    x.heard();
    await x.run(at + 3 * HOUR + MIN);
    expect([x.row(W)?.state, x.heard()]).toEqual(["idle", [{ to: W, text: expect.stringContaining(words) }]]);
    await x.run(at + 3 * HOUR + 12 * MIN);
    expect(x.row(W)).toBeUndefined();
  });
  // чьё: замечание совета 1 янв. 2027, второй круг
  it("с ней говорил человек и не отпустил — уложена через час тишины, а не убрана; отпустил — ушла", async () => {
    const { x, at } = await ended(async (y) => y.put(W, { humanAt: Date.now(), last: Date.now(), spec: { ...y.row(W)!.spec, human: YURI } })), spec = x.row(W)!.spec;
    await x.run(at + 50 * MIN);
    expect(x.row(W)?.state).toBe("idle");
    await x.run(at + 3 * HOUR);
    expect(x.row(W)?.state).toBe("stopped");
    x.put(W, { spec: { ...spec, human: undefined } });
    await x.run(at + 3 * HOUR + 11 * MIN);
    expect(x.row(W)).toBeUndefined();
  });
  it("под ней стоит дочь — уложена, а не убрана; дочери не стало — ушла", async () => {
    const { x, at } = await ended(async (y) => { y.s.state.sessions = [...y.s.state.sessions, session("kid@laptop", 8, { by: W, spec: { name: "kid", cwd: "~", under: y.row(W)!.serial } })]; }), rows = () => x.s.state.sessions;
    expect(x.row(W)?.state).toBe("idle");
    await x.run(at + 90 * MIN);
    expect([x.row(W)?.state, x.row("kid@laptop")?.state]).toEqual(["stopped", "idle"]);
    x.s.state.sessions = rows().filter((s) => s.callsign !== "kid@laptop");
    await x.run(at + 101 * MIN);
    expect(x.row(W)).toBeUndefined();
  });
  it("решили уложить, а ей тем временем написали: идущий ход не обрывают", async () => {
    const x = await moored(), at = Date.now(), { answer } = x.s.state;
    await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    const sessions = x.s.platform.sessions;
    let reads = 0;
    // проход прочёл картину первым; к чтению обращения сессия уже занята
    x.s.platform.sessions = async (f) => { if (Date.now() >= at + HOUR && ++reads === 2) x.put(W, { state: "busy" }); return sessions(f); };
    await x.run(at + 61 * MIN);
    x.s.platform.sessions = sessions;
    expect([x.row(W)!.state, x.sent("session.stop"), x.s.state.answer === answer]).toEqual(["busy", [], true]);
  });
});

// чьё: приёмка запроса, 31 дек. 2026 — на рабочем флоте три проекта с «y» в имени: их дела ждали бы друг друга вечно
it.each(["pmy0yard", "Shop-Y2"])("дело ждёт другое у проекта, в чьём имени есть «y» или большая буква, — %s: полный номер и короткий; то кончено — начато и это, сняли — слышит ведущая", async (P) => {
  const x = await moored({}, [], P), open = (title: string, o: object = {}) => x.does("root@laptop", { do: "case", title, ...o }), over = async (id: string) => x.does(`${id}@laptop`, { do: "done", ticket: id, line: "сделала" });
  const [one, two, gone] = [await open("Первое"), await open("Второе"), await open("Третье", { in: "9h" })], never = await open("Ждёт снятого", { ready: [{ text: "кончено", ask: gone }] }), full = await open("Ждёт первого", { ready: [{ text: "кончено", ask: one }] }), short = await open("Ждёт второго", { ready: [{ text: "кончено", ask: "y2" }] });
  await x.does("root@laptop", { do: "drop", ticket: gone, line: "не нужно" });
  await x.run();
  const now = (ids: string[]) => Promise.all(ids.map(async (id) => { const c = await x.get(id); return [c.state, c.step, !!x.row(`${id}@laptop`)]; }));
  expect([one, two, ...(await now([full, short, never]))]).toEqual([`${P}-y1`, `${P}-y2`, ["wait", "кончено — «рано»: ещё не кончено", false], ["wait", "кончено — «рано»: ещё не кончено", false], ["stuck", `ждёт снятого — кончено: ${gone} снято`, false]]);
  for (const ids of [[one, two], [full, short]]) { for (const id of ids) await over(id); await x.run(); }
  expect([(await x.get(full)).end, (await x.get(short)).end]).toEqual(["done", "done"]);
});

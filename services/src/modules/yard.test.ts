// Эталоны Верфи на записях и часах: ход дела от заведения до присмотра, руки, приёмка, молчание, сводки. Номера — дизайна page/d-workshop-lead.
// чьё: 1, 2, 11, 14 — слово владельца; 6, 10 — факт; остальное — дизайн, принятый словом «делай».
import { afterEach, describe, expect, it, vi } from "vitest";
import { ANYA, notes, phones, YURI as PHONE } from "../../test/coders.ts";
import { cut, HOUR, MIN, moored, number, session, serial, type Site, YURI } from "../../test/yard.ts";
import { placeOf } from "./yard/base.ts";
import { landed, pr } from "./yard/events.ts";

const W = "site-y1@laptop";
afterEach(() => vi.useRealTimers());
describe("дело от начала до конца", () => {
  it("завели — открыт работник с делом и под ведущей; сдал — готово, и он ушёл; дело за сессией не числится", async () => {
    const x = await moored();
    const id = await x.does("root@laptop", { do: "case", title: "Герой застревает у столба", gist: "Стоит и бьёт воздух" });
    expect(id).toBe("site-y1");
    await x.run();
    const [open] = x.sent("role.wake");
    expect(open).toMatchObject({ to: "@laptop", name: "site-y1", ticket: "site-y1", from: ".yard", spec: { name: "site-y1", project: "site", cwd: "~/work/site", key: "claude", model: "claude-opus-5-6", title: "работник: весь проект", under: serial(1) } });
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
    expect(await x.get(id)).toMatchObject({ state: "wait", stage: "judge", ready: [{ text: "в стволе", word: "early", note: "открыт team/site#7" }, { text: "0 блокеров" }] });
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

describe("сессии", () => {
  it("эталон 12 · молчит час — процесс стоит, дело его; новая задача — тот же разговор; остановил человек — не поднят, а ведущая знает", async () => {
    const x = await moored({ ready: [{ text: "в стволе", ask: "pr", code: true }] });
    const id = await x.does("root@laptop", { do: "case", title: "Обойти столб" }), at = Date.now();
    await x.run();
    x.prs.set(7, () => ({ state: "open", merged: false }));
    await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7"] });
    await x.run(at + 40 * MIN);
    expect(x.row(W)!.state).toBe("idle");
    await x.run(at + 75 * MIN);
    expect(x.row(W)).toMatchObject({ state: "stopped", halt: { by: ".yard" } });
    // ведущую — корневую — не останавливают никогда
    expect(x.row("root@laptop")!.state).toBe("idle");
    x.prs.set(7, () => ({ state: "closed", merged: false, closed_at: new Date().toISOString() }));
    const was = x.row(W)!.serial;
    await x.run(at + 110 * MIN);
    expect([x.row(W)!.state, x.row(W)!.serial]).toEqual(["idle", was]);
    x.put(W, { state: "stopped", halt: { why: "stop", by: YURI } });
    x.heard();
    await x.run(at + 150 * MIN);
    expect(x.row(W)!.state).toBe("stopped");
    expect(x.heard().map((h) => h.text).join()).toContain("остановлена не Верфью");
  });
  // чьё: стоп совета 1 янв. 2027 и w1730 — ответ шёл голым вводом, а остановленной машина в нём отказывает
  it.each([
    ["ответ на поручение", { to: "helper@laptop", title: "Посчитай прогоны" }, (x: Site, id: string) => x.does("helper@laptop", { do: "done", ticket: id, line: "42 прогона" }), "42 прогона"],
    ["ответ человека", { to: "human", title: "Покупать реликвии?", in: "9h", or: "не покупаю" }, async (x: Site, id: string) => void x.need(await x.s.ask("yard.do", { project: "site", do: "done", ticket: id, line: "Покупать" })), "Покупать"],
    ["возражений нет", { to: "human", title: "Покупать реликвии?", in: "2h", or: "не покупаю" }, async () => {}, "человек не возразил"],
    ["свой час", { to: W, title: "жду CI", in: "2h", or: "проверю CI" }, async () => {}, "час пришёл: проверю CI"],
  ])("ждёт дольше часа — Верфь её уложила; %s её поднимает и доходит один раз", async (_what, ask, answer, words) => {
    const x = await moored({}, [session("helper@laptop", 6)]), at = Date.now();
    await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    const id = await x.does(W, { do: "task", ...ask }), was = x.row(W)!.serial;
    await x.run(at + 65 * MIN);
    expect(x.row(W)).toMatchObject({ state: "stopped", halt: { by: ".yard" } });
    await answer(x, id);
    x.heard();
    await x.run(at + 2 * HOUR + MIN);
    expect([x.row(W)?.state, x.row(W)?.serial, x.heard()]).toEqual(["idle", was, [{ to: W, text: expect.stringContaining(words) }]]);
    await x.run(at + 2 * HOUR + 20 * MIN);
    expect(x.heard()).toEqual([]);
  });
  // чьё: стоп совета 1 янв. 2027, 153-й поезд — ответ отдан, а час её работы в картине прежний: убирали раньше, чем она начинала ход. Читает ли она, знает одна машина
  it.each([
    ["свой час", { to: W, title: "проверить выкладку", in: "20m", or: "проверю выкладку" }, async () => {}, "час пришёл: проверю выкладку"],
    ["молчание человека", { to: "human", title: "Стереть старое?", in: "20m", or: "не стираю" }, async () => {}, "человек не возразил"],
    ["ответ на поручение", { to: "helper@laptop", title: "Посчитай прогоны" }, (x: Site, id: string) => x.does("helper@laptop", { do: "done", ticket: id, line: "42 прогона" }), "42 прогона"],
  ])("дело кончено, а ждала она меньше своей тишины; %s: сперва прочтёт и кончит ход, потом уйдёт", async (_what, ask, answer, words) => {
    const x = await moored({}, [session("helper@laptop", 6)]), at = Date.now(), one = await x.does("root@laptop", { do: "case", title: "Починить выкладку" });
    await x.run();
    const id = await x.does(W, { do: "task", ...ask });
    await x.does(W, { do: "done", ticket: one, line: "сделано", links: [] });
    await x.run();
    x.heard();
    vi.setSystemTime(at + 20 * MIN);
    await answer(x, id);
    await x.run(at + 21 * MIN);
    // стенд падает, если Верфь уберёт ту, что ввода не прочла
    expect([x.row(W)?.state, x.heard()]).toEqual(["idle", [{ to: W, text: expect.stringContaining(words) }]]);
    await x.run(at + 26 * MIN);
    expect(x.row(W)?.state).toBe("idle");
    await x.run(at + 32 * MIN);
    expect(x.row(W)).toBeUndefined();
  });
  // чьё: тот же стоп — о чужом вводе Верфь не знает вовсе
  it("соседка написала той, кого пора убрать, а ход ещё не начался: машина отказывает, и сессия цела; прочла и молчит — ушла", async () => {
    const x = await moored(), at = Date.now(), id = await x.does("root@laptop", { do: "case", title: "Починить выкладку" }), writes = () => x.s.platform.deliver(x.s.fleet, { type: "message", id: "r1", to: W, from: "root@laptop", text: "как ты починила?" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "сделано", links: [] });
    await x.run();
    vi.setSystemTime(at + 20 * MIN);
    await writes();
    await x.run(at + 20 * MIN);
    expect([x.row(W)?.state, x.sent("session.remove").length, x.warns]).toEqual(["idle", 1, []]);
    await x.run(at + 31 * MIN);
    expect(x.row(W)).toBeUndefined();
  });
  it("задача к ней в пути, а машина ввода не берёт: за тишину её не останавливают, и дойдёт она тому же процессу", async () => {
    const x = await moored({ ready: [{ text: "в стволе", ask: "pr", code: true }] }), at = Date.now(), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    x.prs.set(7, () => ({ state: "closed", merged: false, closed_at: new Date().toISOString() }));
    x.broken.set("notice", "машина не на связи");
    await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7"] });
    await x.run();
    await x.run(at + 70 * MIN);
    expect([x.sent("session.stop"), x.row(W)!.state]).toEqual([[], "idle"]);
    x.broken.clear();
    x.heard();
    await x.run(at + 82 * MIN);
    expect(x.heard().filter((h) => h.to === W)).toEqual([{ to: W, text: expect.stringContaining("«нет»: закрыт без слияния") }]);
  });
  // чьё: факт — коробка 154-го поезда, 1 янв. 2027: задачу сдали через 150 мс после открытия, а служба ещё не знала, чья это сессия
  it("сдала раньше, чем машина ответила, кого открыла: задача её по имени, и дело кончено; конец хода и остаток уходящей — так же", async () => {
    const x = await moored(), cases = [await x.does("root@laptop", { do: "case", title: "Обойти столб" }), await x.does("root@laptop", { do: "case", title: "Открыть дверь" }), await x.does("root@laptop", { do: "case", title: "Поднять ключ" })], seen: unknown[] = [];
    x.late.set("role.wake", async (f) => {
      const callsign = `${(f as { name?: string }).name}@laptop`, n = cases.findIndex((id) => callsign === `${id}@laptop`);
      if (n < 0) return;
      vi.setSystemTime(Date.now() + 3_000);
      const ask = async (type: string) => (await x.s.ask(type, { project: "site", serial: x.row(callsign)!.serial }, "klaptop")).result;
      if (n === 0) seen.push((await x.act(callsign, { do: "done", ticket: cases[0], line: "обошла", links: [] })).ok);
      if (n === 1) seen.push(await ask("work.turn"));
      if (n === 2) seen.push(await ask("work.owes"));
    });
    await x.run();
    expect(seen).toHaveLength(3);
    expect(seen).toEqual(expect.arrayContaining([true, { words: expect.stringContaining("site-y2") }, { held: [expect.objectContaining({ id: "site-y3" })] }]));
    expect([(await x.get(cases[0]!)).end, (await x.get(cases[1]!)).who]).toEqual(["done", "site-y2@laptop"]);
  });
  describe("открыли, а ответ машины потерялся", () => {
    /** Работница дела открыта, ответ о ней не дошёл; line — что было в деле раньше. */
    async function lost() {
      const x = await moored({ pace: { quiet: "2m" } }), at = Date.now(), { answer } = x.s.state;
      x.s.state.answer = (f) => { const r = answer(f); return f.type === "role.wake" ? { id: f.id!, type: "reply", ok: false, error: "timeout" } : r; };
      const id = await x.does("root@laptop", { do: "case", title: "Обойти столб", line: "дверь не трогать" });
      await x.does("root@laptop", { do: "say", ticket: id, line: "ветка old" });
      await x.run();
      x.s.state.answer = answer;
      return { x, at, id };
    }
    it("повтор несёт и то, что было с делом: прошлого ввода она могла и не получить", async () => {
      const { x, at } = await lost();
      await x.run(at + 7 * MIN);
      expect([...x.sent("role.wake"), ...x.sent("notice")].filter((f) => f.uuid && f.name !== "root").map((f) => [f.type, f.text!.includes("ветка old")])).toEqual([["role.wake", true], ["notice", true]]);
    });
    it("она назвала срок: до него её не будят", async () => {
      const { x, at, id } = await lost();
      await x.does(W, { do: "say", ticket: id, line: "жду сборку", in: "1h", or: "посмотрю сборку" });
      await x.run(at + 5 * MIN);
      expect(x.row(W)!.state).toBe("stopped");
      x.heard();
      await x.run(at + 40 * MIN);
      expect([x.row(W)!.state, x.heard()]).toEqual(["stopped", []]);
      await x.run(at + HOUR + 2 * MIN);
      expect(x.heard()).toEqual([{ to: W, text: expect.stringContaining("Срок пришёл: посмотрю сборку") }]);
    });
    // чьё: стоп совета 1 янв. 2027, 155-й поезд — пришедшей отдавали любую открытую задачу дела
    it("ведущая тем временем спросила человека: вопрос уходит ему, а пришедшей говорят остановиться", async () => {
      const { x, id } = await lost();
      x.heard();
      await x.does("root@laptop", { do: "task", ticket: id, to: "human", title: "Сносить столб?", in: "2h", or: "не сношу" });
      expect(await x.act(W, { do: "done", ticket: id, line: "снесла", links: [] })).toMatchObject({ ok: false, error: "not_yours" });
      await x.run();
      expect(await x.get(id)).toMatchObject({ state: "you", tasks: [{ end: "lost", who: W }, { kind: "ask", who: "human" }] });
      expect(x.heard()).toEqual([{ to: W, text: expect.stringContaining("Остановись: дело ждёт ответа") }]);
    });
    // чьё: третий круг совета — каждое действие о прежней задаче теряло новую по-своему: сдача, строка, срок
    it.each([["сдаёт", { do: "done", line: "починила дверь", links: [] }], ["говорит", { do: "say", line: "чиню дверь" }], ["называет срок", { do: "say", line: "жду сборку двери", in: "3m", or: "посмотрю сборку" }]])(
      "ведущая тем временем дала другую задачу, а пришедшая %s о прежней: вызов не исполнен, новые слова везут сейчас же, и по ним она сдаёт", async (_what, f) => {
        const { x, at, id } = await lost();
        await x.does("root@laptop", { do: "task", ticket: id, title: "чини окно" });
        x.broken.set("notice", "нет связи");
        await x.run();
        x.broken.clear();
        x.heard();
        expect(await x.act(W, { ticket: id, ...f })).toMatchObject({ ok: false, error: "changed" });
        expect(x.heard()).toEqual([{ to: W, text: expect.stringContaining("чини окно") }]);
        expect(await x.get(id)).toMatchObject({ state: "go", tasks: [{ end: "lost" }, { text: "чини окно" }] });
        await x.does(W, { do: "done", ticket: id, line: "починила окно", links: [] });
        await x.run(at + 20 * MIN);
        expect((await x.get(id)).end).toBe("done");
      });
    it("она упала: её поднимают один раз; не поднялась — дело у ведущей, а не в вечном повторе", async () => {
      const { x, at, id } = await lost();
      x.put(W, { state: "failed" });
      x.broken.set("session.start", "процесс не поднялся");
      await x.run(at + 7 * MIN);
      expect((await x.get(id)).state).toBe("stuck");
      await x.run(at + 40 * MIN);
      expect(x.sent("session.start")).toHaveLength(1);
      x.broken.clear();
      await x.does("root@laptop", { do: "task", ticket: id, title: "доделай" });
      await x.run();
      expect([x.row(W)!.state, (await x.get(id)).state]).toEqual(["idle", "go"]);
    });
  });
  // чьё: случайная проба 1 янв. 2027 — приёмку заводили заново тем же проходом, что её терял: без конца
  it("приёмщица упала и не поднялась — дело у ведущей, а не в вечном повторе; решила — спрашивают снова, ту же", async () => {
    const J = "site-y1-judge@laptop", x = await moored({ ready: [{ text: "0 блокеров", ask: "session" }] }), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "готово", links: [] });
    await x.run();
    x.put(J, { state: "failed" });
    x.broken.set("session.start", "машина не на связи");
    x.heard();
    await x.run(Date.now() + 10 * MIN);
    expect(await x.get(id)).toMatchObject({ state: "stuck", stage: "judge", step: `приёмка вернулась — 0 блокеров: сессия ${J} упала` });
    expect(x.heard()).toEqual([{ to: "root@laptop", text: expect.stringContaining("приёмка строки «0 блокеров» вернулась без решения") }]);
    x.broken.clear();
    await x.does("root@laptop", { do: "edit", ticket: id, in: "1m" });
    await x.run(Date.now() + 2 * MIN);
    expect(x.heard()).toEqual([{ to: J, text: expect.stringContaining("0 блокеров") }]);
    await x.does(J, { do: "done", ticket: id });
    await x.run();
    expect(await x.get(id)).toMatchObject({ state: "over", end: "done" });
  });
  it("завела дело и спросила о нём человека: её дело кончено, но пока он молчит, она на месте, и ответ дойдёт", async () => {
    const x = await moored(), at = Date.now(), one = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    const two = await x.does(W, { do: "case", title: "Открыть дверь" });
    await x.does(W, { do: "task", to: "human", ticket: two, title: "Открывать ключом?", in: "5h", or: "открою ключом" });
    await x.does(W, { do: "done", ticket: one, line: "обошла", links: [] });
    await x.run(at + 30 * MIN);
    expect(x.row(W)?.state).toBe("idle");
    x.need(await x.s.ask("yard.do", { project: "site", do: "done", ticket: two, line: "ключом" }));
    x.heard();
    await x.run(at + 31 * MIN);
    expect(x.heard()).toContainEqual({ to: W, text: expect.stringContaining("человек ответил") });
  });
  // чьё: стоп совета 1 янв. 2027, 155-й поезд — слова срока считались отвезёнными, стоило ей что-нибудь сделать
  it("час пришёл, а слова о нём ещё в пути: ни чужое дело, ни своё, ни конец хода их не съедают", async () => {
    const x = await moored(), id = await x.does("root@laptop", { do: "case", title: "Выложить релиз" }), other = await x.does("root@laptop", { do: "case", title: "Соседнее дело" });
    await x.run();
    const mine = () => x.heard().filter((h) => h.to === W);
    /** срок назван и пришёл, а машина слов о нём не берёт */
    const due = async (or: string) => { await x.does(W, { do: "say", ticket: id, line: "жду", in: "20m", or }); x.broken.set("notice", "нет связи"); await x.run(Date.now() + 21 * MIN); x.broken.clear(); x.heard(); };
    await due("проверю сборку");
    await x.does(W, { do: "say", ticket: other, line: "к сведению" });
    expect(await x.ends(W)).toEqual({});
    await x.run(Date.now() + 8 * MIN);
    expect(mine()).toEqual([{ to: W, text: expect.stringContaining("Срок пришёл: проверю сборку") }]);
    await due("проверю ещё раз");
    expect(await x.act(W, { do: "say", ticket: id, line: "смотрю" })).toMatchObject({ ok: false, error: "changed" });
    expect(mine()).toEqual([{ to: W, text: expect.stringContaining("Срок пришёл: проверю ещё раз") }]);
    await x.does(W, { do: "say", ticket: id, line: "смотрю", in: "2h", or: "выложу" });
  });
  // чьё: тот же совет — ответ упавшей стирал первый же отказ, а корневую Host поднимает сам
  it("ждущая ответа упала: ради него её не поднимают, и он цел; встала — доходит; работницу, чьё дело кончено, он не держит", async () => {
    const x = await moored({}, [session("helper@laptop", 6)]), at = Date.now(), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    const asks = [await x.does("root@laptop", { do: "task", to: "helper@laptop", title: "Посчитай прогоны" }), await x.does(W, { do: "task", to: "helper@laptop", title: "Посчитай столбы" })];
    await x.does(W, { do: "done", ticket: id, line: "обошла", links: [] });
    await x.run();
    for (const c of ["root@laptop", W]) x.put(c, { state: "failed" });
    for (const ticket of asks) await x.does("helper@laptop", { do: "done", ticket, line: "их 42" });
    x.heard();
    await x.run();
    await x.run(at + 40 * MIN);
    expect([x.sent("session.start"), x.row("root@laptop")!.state, x.row(W)]).toEqual([[], "failed", undefined]);
    x.put("root@laptop", { state: "idle" });
    x.heard();
    await x.run(at + 51 * MIN);
    expect(x.heard()).toEqual([{ to: "root@laptop", text: expect.stringContaining("их 42") }]);
    expect((await x.get(asks[1]!)).lines.at(-1)).toMatchObject({ text: "ответ отдать некому: спросившей больше нет" });
  });
  // чьё: третий круг совета — «неизвестно» считали отказом, а сдачу потом отвергали
  it.each([["не дождались ответа", { error: "timeout" }], ["связь оборвалась после отправки", { error: "offline", sent: true as const }]])("поручение взяли, а дошло ли оно, неизвестно (%s): это не отказ, и второго ввода нет", async (_what, lost) => {
    const x = await moored({}, [session("helper@laptop", 6)]), { answer } = x.s.state;
    x.s.state.answer = (f) => { const r = answer(f); return f.type === "notice" ? { id: f.id!, type: "reply", ok: false, ...lost } : r; };
    const at = Date.now(), id = await x.does("root@laptop", { do: "task", to: "helper@laptop", title: "Посчитай прогоны" });
    await x.run();
    x.s.state.answer = answer;
    await x.run(at + 20 * MIN);
    expect([(await x.get(id)).state, x.m.read.filter((r) => r.to === "helper@laptop").length]).toEqual(["go", 1]);
    await x.does("helper@laptop", { do: "done", ticket: id, line: "42" });
    x.heard();
    await x.run();
    expect(x.heard()).toEqual([{ to: "root@laptop", text: expect.stringContaining("42") }]);
  });
  // чьё: приёмка 1 янв. 2027 — отказ запирал ту, что слова уже прочла
  it("слова взяла и прочла, а ответ машины потерялся: сдаёт с первого раза; кончила ход молча — ход вернут", async () => {
    const x = await moored({}, [session("helper@laptop", 6)]), { answer } = x.s.state;
    /** ведущая делает f, сессия это прочла, а машина ответить не смогла */
    const torn = async (f: object) => { x.s.state.answer = (q) => { const r = answer(q); return q.type === "notice" ? { id: q.id!, type: "reply", ok: false, error: "offline", sent: true } : r; }; const id = await x.does("root@laptop", f); await x.run(); x.s.state.answer = answer; return id; };
    await x.does("helper@laptop", { do: "done", ticket: await torn({ do: "task", to: "helper@laptop", title: "Посчитай" }), line: "их 42" });
    const [one, two] = [await x.does("root@laptop", { do: "case", title: "Обойти столб" }), await x.does("root@laptop", { do: "case", title: "Открыть дверь" })], B = `${two}@laptop`;
    await x.run();
    await torn({ do: "task", ticket: one, title: "чини окно" });
    await x.does(`${one}@laptop`, { do: "done", ticket: one, line: "окно починено", links: [] });
    await torn({ do: "task", ticket: two, title: "ключ под ковром" });
    expect([await x.ends(B), await x.ends(B)]).toEqual([{ words: expect.stringContaining(two) }, {}]);
    await x.run();
    expect([(await x.get(one)).end, (await x.get(two)).state]).toEqual(["done", "stuck"]);
  });
  // чьё: четвёртый круг совета и code-dev — новую задачу закрывала сдача прежней, написанная раньше, чем её прочли
  it("новые слова пришли посреди хода: ни один вызов того же шага их не закроет, а верный проходит с первого раза", async () => {
    const x = await moored(), id = await x.does("root@laptop", { do: "case", title: "Открыть дверь" });
    await x.run();
    // шаг у неё долгий: пришедшее ждёт его конца
    Object.assign(x.m.speed, { turn: Infinity, take: 10 * MIN });
    await x.act(W, { do: "say", ticket: id, line: "начала" });
    for (const [words, f] of [["чини окно", { do: "task", title: "дверь не трогай, чини окно" }], ["и раму тоже", { do: "say", line: "и раму тоже" }]] as const) {
      await x.does("root@laptop", { ticket: id, ...f });
      x.m.ends("root@laptop");
      await x.run();
      const step = [{ do: "say", ticket: id, line: "дверь открыта" }, { do: "done", ticket: id, line: "дверь готова", links: [] }];
      for (const call of step) expect([words, (await x.act(W, call, true)).error]).toEqual([words, "changed"]);
      await x.does(W, { do: "say", ticket: id, line: "прочла" });
    }
    // машина не брала ни новой задачи, ни слова о ней: один отказ — и прочла оба
    x.broken.set("notice", "Host обновляется");
    for (const f of [{ do: "task", title: "крась крышу" }, { do: "say", line: "в красный" }]) await x.does("root@laptop", { ticket: id, ...f });
    x.m.ends("root@laptop");
    await x.run();
    x.broken.clear();
    expect((await x.act(W, { do: "done", ticket: id, line: "окно и рама", links: [] })).error).toBe("changed");
    await x.does(W, { do: "done", ticket: id, line: "крыша красная", links: [] });
    x.m.ends(W);
    await x.run();
    expect(await x.get(id)).toMatchObject({ end: "done", tasks: [{ end: "lost" }, { end: "lost" }, { end: "done", line: "крыша красная" }] });
  });
  // чьё: пятый круг совета — настоящий Claude Code после возврата хода нового ввода не видит, его начнёт следующий
  it("ход кончается, а новая задача ещё во вводе: слов о ней нет, и ход отпущен; вернули его о другой — сдача прежнего новую не закроет", async () => {
    const H = "helper@laptop", x = await moored({}, [session(H, 6)]), gives = async (title: string) => { const id = await x.does("root@laptop", { do: "task", to: H, title }); x.m.ends("root@laptop"); await x.run(); return id; };
    const one = await gives("Первое");
    Object.assign(x.m.speed, { turn: Infinity, take: 10 * MIN });
    x.m.acts(H);
    const two = await gives("Второе"), { words } = await x.ends(H);
    expect([words!.includes(one), words!.includes(two)]).toEqual([true, false]);
    expect((await x.act(H, { do: "done", ticket: two, line: "готово" })).error).toBe("changed");
    await x.does(H, { do: "done", ticket: two, line: "второе готово" });
    const three = await gives("Третье");
    expect((await x.act(H, { do: "done", ticket: one, line: "первое готово" }, true)).ok).toBe(true);
    // решать больше нечего, а третье не читано: сколько бы раз ход ни кончался, оно её
    expect([await x.ends(H), await x.ends(H)]).toEqual([{}, {}]);
    x.m.ends(H);
    await x.does(H, { do: "done", ticket: three, line: "третье готово" });
  });
  describe("слово о деле — той, кто его делает, кто бы это ни был", () => {
    const read = (x: Site, who = W) => x.m.read.filter((r) => r.to === who).map((r) => r.frame.text).join("\n"), word = (ticket: string) => ({ do: "say", ticket, line: "дверь не трогай" });
    // чьё: четвёртый круг совета — слово везли, только если сессия уже известна
    it("дело отложено, и слово в нём одно: пришедшая читает его вместе с задачей, и один раз", async () => {
      const x = await moored(), at = Date.now(), id = await x.does("root@laptop", { do: "case", title: "Обойти столб", in: "1h" });
      await x.does("root@laptop", word(id));
      await x.run(at + 61 * MIN);
      await x.run(at + 80 * MIN);
      expect(read(x).split("дверь не трогай")).toHaveLength(2);
    });
    it("сессия ещё открывается: слово ведущей и упавшая CI приходят следом за задачей", async () => {
      const x = await moored({ hook: "ci" }), id = await x.does("root@laptop", { do: "case", title: "Обойти столб", links: ["team/site#7"] });
      x.late.set("role.wake", async () => { x.late.clear(); await x.does("root@laptop", word(id)); await pr(x.s.env, x.outside, x.s.fleet, "site", { pr: "team/site#7", outcome: "changes", text: "почини тест", by: "rev" }, "t1"); });
      await x.run();
      await x.run();
      expect([read(x).split("дверь не трогай").length, read(x).split("почини тест").length]).toEqual([2, 2]);
    });
    it("приёмщица ещё открывается: слово дождётся и её", async () => {
      const x = await moored({ ready: [{ text: "0 блокеров", ask: "session" }] }), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
      await x.run();
      await x.does(W, { do: "done", ticket: id, line: "готово", links: [] });
      x.late.set("role.wake", async () => { x.late.clear(); await x.does("root@laptop", word(id)); });
      await x.run();
      await x.run();
      expect(read(x, "site-y1-judge@laptop").split("дверь не трогай")).toHaveLength(2);
    });
    it("дело сняли, пока сессия открывается: ей говорят остановиться, и она уходит", async () => {
      const x = await moored(), at = Date.now(), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
      x.late.set("role.wake", async () => { x.late.clear(); await x.does("root@laptop", { do: "drop", ticket: id, line: "столба нет" }); });
      await x.run();
      await x.run();
      expect(read(x)).toContain("снято: столба нет");
      await x.run(at + 20 * MIN);
      expect(x.row(W)).toBeUndefined();
    });
    it("работа сдана и её судят: слово ждёт круга, приёмщица слышит его сразу, а «да» — и говорить некому", async () => {
      const x = await moored({ ready: [{ text: "0 блокеров", ask: "session" }] }), J = "site-y1-judge@laptop", [id, two] = [await x.does("root@laptop", { do: "case", title: "Обойти столб" }), await x.does("root@laptop", { do: "case", title: "Открыть дверь" })];
      await x.run();
      for (const n of [id, two]) await x.does(`${n}@laptop`, { do: "done", ticket: n, line: "готово", links: [] });
      await x.run();
      for (const n of [id, two]) await x.does("root@laptop", word(n));
      await x.run();
      expect([read(x, J).includes("дверь не трогай"), read(x).includes("дверь не трогай")]).toEqual([true, false]);
      await x.does(J, { do: "done", ticket: id, no: true, line: "столб стоит" });
      await x.does(`${two}-judge@laptop`, { do: "done", ticket: two });
      await x.run();
      expect([read(x).split("дверь не трогай").length, await x.db().all("SELECT n FROM says")]).toEqual([2, []]);
    });
    // чьё: пятый круг совета — час слова брали раньше, чем прочли дело, и слово снимали как сказанное до задачи
    it("слово сказано в самый миг, когда делу открывают работницу: оно дойдёт, и один раз", async () => {
      const x = await moored(), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" }), { projects } = x.s.platform, here: boolean[] = [];
      // между часом вызова и чтением дела проходят часы: действие ещё спрашивает, кто ведущая
      x.s.platform.projects = async (...a: Parameters<typeof projects>) => { const r = await projects(...a); if (here.push(!!x.row(W)) === 2) { await x.run(); here.push(!!x.row(W)); } return r; };
      await x.does("root@laptop", word(id));
      x.s.platform.projects = projects;
      for (let i = 0; i < 2; i++) await x.run();
      expect([here.slice(0, 2), here.at(-1), read(x).split("дверь не трогай").length]).toEqual([[false, false], true, 2]);
    });
    it("давшая поручение решает о нём, как ведущая о деле: её слово читают раньше, чем сдают", async () => {
      const H = "helper@laptop", x = await moored({}, [session(H, 6), session("boss@laptop", 7)]), id = await x.does("boss@laptop", { do: "task", to: H, title: "Почини дверь" });
      await x.run();
      Object.assign(x.m.speed, { turn: Infinity, take: 10 * MIN });
      x.m.acts(H);
      await x.does("boss@laptop", word(id));
      x.m.ends("boss@laptop");
      await x.run();
      // и словами её же: по отправителю машина знает, кого спрашивать о поручении
      expect(x.sent("notice").map((f) => [f.from, f.kind])).toEqual([["boss@laptop", "task"], ["boss@laptop", "task"]]);
      expect((await x.act(H, { do: "done", ticket: id, line: "дверь готова" }, true)).error).toBe("changed");
      await x.does(H, { do: "done", ticket: id, line: "двери не трогала" });
    });
    it("в дело влили дубль: той, кто его делает, — словом, с новыми строками и сказанным о дубле; пришедшей позже — с хронологией", async () => {
      const x = await moored(), later = { do: "case", in: "1h" }, at = Date.now(), ready = [{ text: "петля смазана", ask: "human" }];
      const [now_, next, a, b] = [await x.does("root@laptop", { do: "case", title: "Вход сломан" }), await x.does("root@laptop", { ...later, title: "Крыша течёт" }), await x.does("root@laptop", { ...later, title: "Дверь скрипит", ready }), await x.does("root@laptop", { ...later, title: "Потолок мокрый" })];
      await x.run();
      for (const [dup, into] of [[a, now_], [b, next]] as const) { await x.does("root@laptop", word(dup)); await x.does("root@laptop", { do: "drop", ticket: dup, into, line: "одна причина" }); }
      await x.run();
      expect(read(x)).toMatch(/слито site-y3 «Дверь скрипит» — одна причина[^]*петля смазана[^]*root@laptop: дверь не трогай/);
      await x.run(at + 61 * MIN);
      await x.run();
      expect(read(x, `${next}@laptop`)).toMatch(/Что было:[^]*слито site-y4 «Потолок мокрый» — одна причина\n— root@laptop: \(site-y4\) дверь не трогай/);
    });
    // чьё: приёмка 1 янв. 2027 — ожидания себе не возят, и слово о нём лежало до самого срока
    it("ожидание себе и вопрос человеку: слово о них слышит давшая, и сразу, хотя бы дело тут же кончилось", async () => {
      const H = "helper@laptop", x = await moored({}, [session(H, 6), session("other@laptop", 7)]), man = async (f: object) => x.need(await x.s.ask("yard.do", { project: "site", ...f }));
      const wait = await x.does(H, { do: "task", to: H, title: "Жду выкладку", in: "3h", or: "посмотрю сама" }), ask = await x.does(H, { do: "task", to: "human", title: "Стереть старое?", in: "3h", or: "не стираю" });
      await x.run();
      await x.does("root@laptop", { do: "say", ticket: wait, line: "выложено, смотри" });
      await man({ do: "edit", ticket: wait, gist: "теперь на втором флоте" });
      await x.does("other@laptop", { do: "say", ticket: ask, line: "на нём держится отчёт" });
      await man({ do: "done", ticket: ask, line: "не стирай" });
      await x.run();
      for (const said of ["выложено, смотри", "переписала — суть", "на нём держится отчёт", "не стирай"]) expect(read(x, H).split(said), said).toHaveLength(2);
    });
    it("сказанное между сдачей и приёмкой приёмщица получает вместе с работой", async () => {
      const x = await moored({ ready: [{ text: "правка слита", ask: "pr", code: true }, { text: "0 блокеров", ask: "session" }] }), at = Date.now(), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
      await x.run();
      await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7"] });
      await x.run();
      await x.does("root@laptop", word(id));
      x.prs.set(7, () => ({ state: "closed", merged: true, merged_at: new Date().toISOString() }));
      await x.run(at + 40 * MIN);
      expect(read(x, "site-y1-judge@laptop")).toMatch(/Прими работу[^]*После сдачи сказали:\n— root@laptop: дверь не трогай/);
    });
    // чьё: случайная проба 1 янв. 2027
    it("дело вернулось к прежней работнице после другой: сказанное без неё приходит с задачей", async () => {
      const x = await moored({}, [session("helper@laptop", 6)]), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" }), H = "helper@laptop", at = Date.now();
      const gives = async (f: object) => { await x.does("root@laptop", { ticket: id, ...f }); await x.run(); };
      await x.run();
      for (const f of [{ do: "task", to: H, title: "возьми ты" }, word(id), { do: "task", to: W, title: "доделай" }]) await gives(f);
      expect([read(x, H), read(x)].map((t) => t.split("дверь не трогай").length)).toEqual([2, 2]);
      // и ждала та, другая, а её срок пришёл, но не доехал
      for (const f of [{ do: "task", to: H, title: "снова ты" }, { do: "say", line: "и крышу" }]) await gives(f);
      await x.does(H, { do: "say", ticket: id, line: "жду", in: "5m", or: "посмотрю" });
      x.broken.set("notice", "Host обновляется");
      await x.run(at + 10 * MIN);
      x.broken.clear();
      await gives({ do: "task", to: W, title: "доделай ты" });
      expect(read(x)).toContain("и крышу");
    });
    it("срок пришёл, а сессию тем временем убрали: новая получает дело целиком, а не одни слова срока", async () => {
      const x = await moored(), at = Date.now(), id = await x.does("root@laptop", { do: "case", title: "Обойти столб", gist: "столб — в воде" });
      await x.run();
      await x.does(W, { do: "say", ticket: id, line: "жду", in: "5m", or: "проверю брод" });
      x.broken.set("notice", "Host обновляется");
      await x.run(at + 6 * MIN);
      x.m.answer({ type: "session.remove", id: "r", to: W, from: YURI });
      x.broken.clear();
      x.m.read.length = 0;
      await x.run(at + 20 * MIN);
      expect(read(x)).toMatch(/столб — в воде[^]*Сейчас: Срок пришёл: проверю брод/);
    });
    it("ведущая переписала дело, пока задача в руках: узнают и работница, и приёмщица", async () => {
      const x = await moored({ ready: [{ text: "0 блокеров", ask: "session" }] }), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" }), rewrites = async (gist: string) => { await x.run(); await x.does("root@laptop", { do: "edit", ticket: id, gist }); await x.run(); };
      await rewrites("столб — в воде");
      await x.does(W, { do: "done", ticket: id, line: "готово", links: [] });
      await rewrites("столб — на берегу");
      expect([read(x), read(x, "site-y1-judge@laptop")]).toEqual([expect.stringContaining("переписала — суть"), expect.stringContaining("переписала — суть")]);
    });
  });
  // чьё: шестой круг совета — работа, добавленная делу под присмотром, пропадала, а дело кончалось «сделано»
  describe("дело сделано или сдано: добавленная работа не пропадает, а слово слышит ведущая", () => {
    const N = { text: "красных нет", ask: "number:red" }, LOOP = { text: "петля смазана", ask: "human" }, PR = { text: "правка слита", ask: "pr" };
    const read = (x: Site, who: string) => x.m.read.filter((r) => r.to === who).map((r) => r.frame.text).join("\n");
    /** y1 сдано и стоит под присмотром: число в цели. Ведёт его fight, а слова говорит корневая. */
    async function watched() {
      const x = await moored({ tags: [{ name: "fight", lead: {} }], numbers: { red: number() } }), id = await x.does("root@laptop", { do: "case", tag: "fight", title: "Вход сломан", ready: [N] });
      x.says.set("true", () => "0");
      await x.run();
      await x.does(W, { do: "done", ticket: id, line: "починила", links: [] });
      const later = async (h: number) => { for (const ms of [h * HOUR, 5]) await x.run(Date.now() + ms); };
      await later(1);
      expect((await x.get(id)).state).toBe("watch");
      x.m.read.length = 0;
      return { x, id, later };
    }
    it("ведущая велела делать дальше, а работа сдана и ждёт слияния: задача — работнице, и ответ «да» прежней сдаче дела не кончает", async () => {
      const x = await moored({ ready: [PR] }), id = await x.does("root@laptop", { do: "case", title: "Вход сломан" });
      await x.run();
      await x.does(W, { do: "done", ticket: id, line: "починила", links: ["team/site#7"] });
      await x.run();
      expect((await x.get(id)).state).toBe("wait");
      await x.does("root@laptop", { do: "task", ticket: id, title: "почини и окно" });
      x.prs.set(7, () => ({ state: "closed", merged: true, merged_at: new Date().toISOString() }));
      await x.run();
      expect([read(x, W).includes("почини и окно"), (await x.get(id)).state]).toEqual([true, "go"]);
      await x.does(W, { do: "done", ticket: id, line: "и окно", links: [] });
      await x.run();
      expect((await x.get(id)).end).toBe("done");
    });
    it.each(["drop", "edit", "task"] as const)("под присмотром: дубль и «сделай ещё» возвращают дело в работу, новую строку спрашивают — %s", async (how) => {
      const { x, id, later } = await watched();
      if (how === "drop") {
        const dup = await x.does("root@laptop", { do: "case", title: "Вход сломан снова", gist: "петля скрипит", in: "5h", ready: [LOOP] });
        await x.does("root@laptop", { do: "say", ticket: dup, line: "дверь не трогай", links: ["team/site#8"] });
        await pr(x.s.env, x.outside, x.s.fleet, "site", { pr: "team/site#8", outcome: "changes", text: "нужен тест", by: "rev" }, "t1");
        await x.does("root@laptop", { do: "drop", ticket: dup, into: id, line: "то же" });
      } else await x.does("root@laptop", { ticket: id, ...(how === "edit" ? { do: "edit", ready: [N, LOOP] } : { do: "task", title: "петля скрипит" }) });
      await x.run();
      if (how !== "edit") {
        expect(read(x, W)).toMatch(how === "drop" ? /петля скрипит[^]*петля смазана[^]*дверь не трогай[^]*нужен тест/ : /петля скрипит/);
        await x.does(W, { do: "done", ticket: id, line: "смазала", links: [] });
      }
      await later(1);
      if (how !== "task") {
        expect((await x.get(id)).state).toBe("you");
        x.need(await x.s.ask("yard.do", { project: "site", do: "done", ticket: id, line: "да" }));
        await x.run();
      }
      await later(80);
      expect(await x.get(id)).toMatchObject({ end: "done", ready: how === "task" ? [{ word: "yes" }] : [{ word: "yes" }, { text: "петля смазана", word: "yes" }] });
    });
    it("слово о деле, которое никто не делает: слышит ведущая, а сказавшей прямо сказано, кто его услышит", async () => {
      const { x, id, later } = await watched(), F = "fight@laptop", says = async (who: string, line: string) => x.need<{ notes?: { sign: string; text: string }[] }>(await x.act(who, { do: "say", ticket: id, line })).notes?.find((n) => n.sign === "некому")?.text;
      expect(await says("root@laptop", "петля снова скрипит")).toMatch(/услышит ведущая.*do "task"/);
      expect(await says(F, "посмотрю сама")).toMatch(/не услышит никто.*do "task"/);
      await x.run();
      expect([read(x, F).split("петля снова скрипит").length, read(x, F).includes("посмотрю сама")]).toEqual([2, false]);
      await later(80);
      expect([(await x.get(id)).end, await says("root@laptop", "и опять")]).toEqual(["done", expect.stringMatching(/кончено: слово услышит ведущая.*do "case"/)]);
      await x.run();
      expect(read(x, F)).toContain("и опять");
    });
    it("под присмотром: правку назвали — о ней спросят; событие с тем же ключом заводит новое дело; другое дело, что ждало этого, дождалось", async () => {
      const x = await moored({ numbers: { red: number() }, ready: [{ ...PR, code: true }] }), e = { key: "nightly", title: "Ночная упала", text: "ночная упала", by: ".builds" }, place = placeOf(x.s.env, x.outside, x.s.fleet, "site");
      x.says.set("true", () => "0");
      const { id } = await landed(place, "project", e), waits = await x.does("root@laptop", { do: "case", title: "Ждёт ночной", ready: [{ text: "ночная чинена", ask: id }] });
      await x.does("root@laptop", { do: "edit", ticket: id, ready: [N] });
      await x.run();
      for (const n of [id, waits]) await x.does(`${n}@laptop`, { do: "done", ticket: n, line: "готово", links: [] });
      for (let i = 0; i < 3; i++) await x.run(Date.now() + HOUR);
      expect([(await x.get(id)).state, (await x.get(waits)).end]).toEqual(["watch", "done"]);
      const again = await landed(place, "project", e);
      expect([again.note, again.id === id]).toEqual([false, false]);
      await pr(x.s.env, x.outside, x.s.fleet, "site", { pr: "team/site#9", outcome: "merged", body: `Закрывает: ${id}`, by: "rev" } as Parameters<typeof pr>[4], "t1");
      await x.run();
      expect((await x.get(id)).state).toBe("wait");
    });
    // чьё: приёмка 1 янв. 2027 — «да» о первой правке отвечало и за вторую, открытую
    it.each(["сдано, идёт приёмка", "под присмотром"])("назвали вторую правку, ещё открытую: %s — дело не кончится, пока и её не сольют", async (state) => {
      const x = await moored({ numbers: { red: number() }, ready: [PR] }), J = { text: "0 блокеров", ask: "session" }, merged = { state: "closed", merged: true, merged_at: new Date().toISOString() }, two = { state: "open", merged: false }, later = async (h: number) => { for (const ms of [h * HOUR, 5]) await x.run(Date.now() + ms); };
      const id = await x.does("root@laptop", { do: "case", title: "Вход сломан", ready: [state === "под присмотром" ? N : J] });
      x.says.set("true", () => "0");
      x.prs.set(7, () => merged).set(8, () => two);
      await x.run();
      await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7"] });
      for (const h of [1, 1]) await later(h);
      expect((await x.get(id)).state).toBe(state === "под присмотром" ? "watch" : "go");
      await x.does("root@laptop", { do: "say", ticket: id, line: "вот вторая", links: ["team/site#8"] });
      await x.run();
      if (state !== "под присмотром") await x.does("site-y1-judge@laptop", { do: "done", ticket: id });
      await later(1);
      expect((await x.get(id)).ready.find((l) => l.text === PR.text)).toMatchObject({ word: "early", note: expect.stringContaining("team/site#8") });
      Object.assign(two, merged);
      for (const h of [1, 1, 80]) await later(h);
      expect((await x.get(id)).end).toBe("done");
    });
    // чьё: случайная проба 1 янв. 2027
    it("названной сессии задача не дошла, а ведущая вернула дело правкой: слова её прежние, а не «сделай дело»", async () => {
      const H = "helper@laptop", x = await moored({}, [session(H, 6)]), id = await x.does("root@laptop", { do: "case", title: "Вход сломан", to: H });
      await x.run();
      x.broken.set("notice", "Host обновляется");
      await x.does("root@laptop", { do: "task", ticket: id, title: "петлю не трогай" });
      await x.run();
      x.broken.clear();
      expect((await x.get(id)).state).toBe("stuck");
      x.m.read.length = 0;
      await x.does("root@laptop", { do: "edit", ticket: id, urgent: true });
      await x.run();
      expect(read(x, H)).toContain("Сейчас: петлю не трогай");
    });
    it("дубль сливают, а основное дело в тот же миг сменили или кончили: слияние не прошло, и ничего не стёрто", async () => {
      const x = await moored(), id = await x.does("root@laptop", { do: "case", title: "Вход" }), dup = await x.does("root@laptop", { do: "case", title: "Дверь", in: "5h", ready: [LOOP] }), merge = { do: "drop", ticket: dup, into: id, line: "одно" };
      await x.run();
      cut.before = () => x.does(W, { do: "say", ticket: id, line: "начала", links: ["team/site#7"] });
      expect((await x.act("root@laptop", merge)).error).toBe("changed");
      cut.before = async () => x.need(await x.s.ask("yard.do", { project: "site", do: "done", ticket: id, line: "принято" }));
      expect((await x.act("root@laptop", merge)).error).toBe("changed");
      expect([(await x.get(id)).links, (await x.get(id)).end, (await x.get(dup)).state]).toEqual([["team/site#7"], "done", "wait"]);
    });
  });
  // чьё: правило третьего круга — итог обращения пишут, только если везли ещё то, что в записях
  it("пока ответ машины шёл, у работницы пришёл срок, а поручение дали заново и снова сдали: слова срока и второй ответ доходят", async () => {
    const x = await moored({}, [session("helper@laptop", 6)]), id = await x.does("root@laptop", { do: "task", to: "helper@laptop", title: "Посчитай прогоны" });
    await x.run();
    x.late.set("notice", async (f) => {
      if ((f as { kind?: string }).kind !== "result") return;
      x.late.clear();
      await x.does("root@laptop", { do: "task", ticket: id, title: "не то: посчитай дубли" });
      expect(await x.act("helper@laptop", { do: "say", ticket: id, line: "всё сказала" })).toMatchObject({ error: "changed" });
      await x.run();
      await x.does("helper@laptop", { do: "done", ticket: id, line: "дублей 7" });
    });
    await x.does("helper@laptop", { do: "done", ticket: id, line: "прогонов 42" });
    x.heard();
    await x.run();
    expect(x.heard().map((h) => [h.to, h.text])).toEqual([["root@laptop", expect.stringContaining("прогонов 42")], ["helper@laptop", expect.stringContaining("посчитай дубли")], ["root@laptop", expect.stringContaining("дублей 7")]]);
    const open = await x.does("root@laptop", { do: "case", title: "Выложить релиз" }), name = open.slice(0), T = `${name}@laptop`;
    x.late.set("role.wake", async (f) => {
      if ((f as { name?: string }).name !== name) return;
      x.late.clear();
      await x.does(T, { do: "say", ticket: open, line: "жду", in: "1m", or: "проверю сборку" });
      await x.run(Date.now() + 2 * MIN);
    });
    await x.run();
    await x.run(Date.now() + MIN);
    expect(x.heard().filter((h) => h.to === T).map((h) => h.text)).toEqual([expect.stringContaining("Выложить релиз"), expect.stringContaining("Срок пришёл: проверю сборку")]);
  });
  // чьё: то же правило — слова о деле пропадали вместе с одним неудачным обращением
  it("слова ведущей и ответ человека доходят и тогда, когда машины нет на связи; «остановись» опоздало — его не говорят", async () => {
    const x = await moored(), at = Date.now(), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    for (const type of ["role.wake", "notice", "message"]) x.broken.set(type, "нет связи");
    await x.does("root@laptop", { do: "say", ticket: id, line: "дверь не трогай" });
    await x.does("root@laptop", { do: "task", ticket: id, to: "human", title: "Сносить столб?", in: "3h", or: "не сношу" });
    x.need(await x.s.ask("yard.do", { project: "site", do: "done", ticket: id, line: "сноси" }));
    await x.does("root@laptop", { do: "task", ticket: id, title: "снеси столб" });
    await x.run();
    x.broken.clear();
    await x.run(at + 12 * MIN);
    const read = (who: string) => (x.row(who), x.m.read.filter((r) => r.to === who).map((r) => r.frame.text));
    expect(read(W)).toHaveLength(4);
    expect(read(W)).toEqual(expect.arrayContaining(["Обойти столб", "дверь не трогай", "человек ответил — сноси", "снеси столб"].map((t) => expect.stringContaining(t))));
    expect(read("root@laptop")).toContainEqual(expect.stringContaining("человек ответил — сноси"));
  });
  it("ждущую ответа остановил человек: ответ её не поднимает и машину зря не дёргает, а запустили — доходит", async () => {
    const x = await moored({}, [session("helper@laptop", 6)]), at = Date.now();
    await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    const id = await x.does(W, { do: "task", to: "helper@laptop", title: "Посчитай прогоны" });
    await x.run();
    x.put(W, { state: "stopped", halt: { why: "stop", by: YURI } });
    await x.does("helper@laptop", { do: "done", ticket: id, line: "42 прогона" });
    x.heard();
    await x.run(at + 40 * MIN);
    expect([x.row(W)!.state, x.heard().filter((h) => h.to === W), x.warns]).toEqual(["stopped", [], []]);
    x.put(W, { state: "idle", halt: undefined, last: at + 40 * MIN });
    await x.run(at + 51 * MIN);
    expect(x.heard()).toEqual([{ to: W, text: expect.stringContaining("42 прогона") }]);
  });
  // чьё: w1730 — срок взятого поручения и «сделай ещё» шли той же дорогой: взявшая считалась потерянной
  it("взяла поручение, назвала срок и уложена: в срок её поднимают; не то — её же поднимают ещё раз; дело называют и уложенной", async () => {
    const x = await moored({}, [session("a@laptop", 5), session("coder@laptop", 7, { by: ".workshop" })]), at = Date.now();
    const id = await x.does("a@laptop", { do: "task", to: "coder@laptop", title: "Собери журнал" });
    await x.run();
    await x.does("coder@laptop", { do: "say", ticket: id, line: "жду прогон", in: "3h", or: "соберу журнал" });
    await x.run(at + 65 * MIN);
    expect(x.row("coder@laptop")!.state).toBe("stopped");
    x.heard();
    // в срок машина не на связи: задача её, и обратятся ещё раз
    x.broken.set("session.start", "машина не на связи");
    await x.run(at + 3 * HOUR + MIN);
    expect([(await x.get(id)).state, x.heard()]).toEqual(["go", []]);
    x.broken.clear();
    await x.run(at + 3 * HOUR + 12 * MIN);
    expect([x.row("coder@laptop")!.state, x.heard()]).toEqual(["idle", [{ to: "root@laptop", text: expect.stringContaining("задача не доходит: offline") }, { to: "coder@laptop", text: expect.stringContaining("Срок пришёл: соберу журнал") }]]);
    await x.does("coder@laptop", { do: "done", ticket: id, line: "вот журнал" });
    await x.run(at + 5 * HOUR);
    expect(x.row("coder@laptop")!.state).toBe("stopped");
    x.heard();
    await x.does("a@laptop", { do: "task", ticket: id, title: "а за неделю?" });
    await x.run();
    expect([x.row("coder@laptop")!.state, x.heard()]).toEqual(["idle", [{ to: "coder@laptop", text: expect.stringContaining("а за неделю?") }]]);
    await x.does("coder@laptop", { do: "done", ticket: id, line: "вот и за неделю" });
    await x.run(at + 7 * HOUR);
    expect(x.row("coder@laptop")!.state).toBe("stopped");
    const next = await x.does("root@laptop", { do: "case", title: "Почини журнал", to: "coder@laptop" });
    x.heard();
    await x.run();
    expect([x.row("coder@laptop")!.state, x.heard().filter((h) => h.to === "coder@laptop")]).toEqual(["idle", [{ to: "coder@laptop", text: expect.stringContaining(next) }]]);
    x.put("coder@laptop", { state: "stopped", halt: { why: "stop", by: YURI } });
    expect(await x.act("root@laptop", { do: "case", title: "Ещё одно", to: "coder@laptop" })).toMatchObject({ ok: false, error: "not_given" });
  });
  // чьё: стоп совета 1 янв. 2027 — уборка смотрела только на открытую задачу самой сессии
  describe("дело кончено, а работница ещё нужна", () => {
    /** Дело кончено человеком через минуту после начала; before — что работница успела до того. */
    async function ended(before: (x: Site) => Promise<unknown>, sessions = [session("helper@laptop", 6)]) {
      const x = await moored({}, sessions), at = Date.now(), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
      await x.run();
      const got = await before(x);
      x.need(await x.s.ask("yard.do", { project: "site", do: "done", ticket: id, line: "ок" }));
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
  // чьё: стоп совета 1 янв. 2027 — часа слова человека у давно открытых сессий и у машин на прежней сборке нет, а пометка «с человеком» есть
  it("с сессией человек: часа его слова нет, а пометка стоит — не трогают и слов в конце хода нет; пометку сняли — уложена", async () => {
    const x = await moored({}, [session("coder@laptop", 7, { by: ".workshop", spec: { name: "coder", cwd: "~", human: YURI } })]), at = Date.now(), end = async () => (await x.s.ask("work.turn", { project: "site", serial: serial(7) }, "klaptop")).result;
    await x.does("root@laptop", { do: "task", to: "coder@laptop", title: "Посчитай прогоны" });
    await x.run();
    await x.run(at + 5 * HOUR);
    expect([x.row("coder@laptop")!.state, await end()]).toEqual(["idle", {}]);
    x.put("coder@laptop", { spec: { name: "coder", cwd: "~", project: "site" } });
    expect(await end()).toMatchObject({ words: expect.any(String) });
    await x.run(at + 5 * HOUR + 11 * MIN);
    expect(x.row("coder@laptop")!.state).toBe("stopped");
  });
  // чьё: факт — живая проверка в коробке 31 дек. 2026: сроки короткие, дело кончено, а работник стоял в списке ещё шесть минут
  it("дело кончено — работник уходит: остановленный за тишину сразу, свободный — не позже своей тишины", async () => {
    const x = await moored({ pace: { quiet: "1m", beat: "1m" }, ready: [{ text: "в стволе", ask: "pr", code: true }] }), at = Date.now(), slow = await x.does("root@laptop", { do: "case", title: "Обойти столб" }), fast = await x.does("root@laptop", { do: "case", title: "Прочесть журнал", ready: [] });
    await x.run();
    x.prs.set(7, () => ({ state: "open", merged: false }));
    await x.does(W, { do: "done", ticket: slow, line: "готово", links: ["team/site#7"] });
    await x.does("site-y2@laptop", { do: "done", ticket: fast, line: "прочла", links: [] });
    await x.run();
    expect([(await x.get(fast)).end, x.row("site-y2@laptop")?.state]).toEqual(["done", "idle"]);
    await x.run(at + 2 * MIN);
    expect([x.row("site-y2@laptop"), x.row(W)?.state]).toEqual([undefined, "stopped"]);
    x.prs.set(7, () => ({ state: "closed", merged: true, merged_at: new Date().toISOString() }));
    await x.run(at + 4 * MIN);
    expect([(await x.get(slow)).end, x.row(W)]).toEqual(["done", undefined]);
  });
  // чьё: случайная проба 1 янв. 2027 — кто она, дело узнавало через шесть минут: сдать она не могла, а остановленную было не поднять
  it("машина открыла работника, а ответ её потерялся: сдаёт он сразу; уложен раньше повтора — в срок его поднимают", async () => {
    const x = await moored({ pace: { quiet: "2m" } }), at = Date.now(), { answer } = x.s.state, lose = (on: boolean) => void (x.s.state.answer = on ? (f) => { const r = answer(f); return f.type === "role.wake" ? { id: f.id!, type: "reply", ok: false, error: "timeout" } : r; } : answer);
    lose(true);
    const one = await x.does("root@laptop", { do: "case", title: "Обойти столб" }), two = await x.does("root@laptop", { do: "case", title: "Открыть дверь" });
    await x.run();
    lose(false);
    await x.does(W, { do: "done", ticket: one, line: "обошла", links: [] });
    await x.does("site-y2@laptop", { do: "say", ticket: two, line: "жду сборку", in: "1h", or: "посмотрю сборку" });
    await x.run(at + 5 * MIN);
    expect([(await x.get(one)).end, x.row("site-y2@laptop")!.state]).toEqual(["done", "stopped"]);
    x.heard();
    await x.run(at + HOUR + 2 * MIN);
    expect([x.row("site-y2@laptop")!.state, x.heard()]).toEqual(["idle", [{ to: "site-y2@laptop", text: expect.stringContaining("Срок пришёл: посмотрю сборку") }]]);
  });
  it("не открылась — дело на месте, ведущая слышит, проход пробует снова через предел, а не сразу", async () => {
    const x = await moored(), at = Date.now();
    x.broken.set("role.wake", "машина не на связи");
    const id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    expect(x.sent("role.wake")).toHaveLength(1);
    x.broken.clear();
    await x.run(at + 12 * MIN);
    expect(await x.get(id)).toMatchObject({ state: "go", who: W });
  });
  it("ход кончается без решения — слова один раз, потом задача уходит ведущей; назвала срок или идёт фон — молча", async () => {
    const x = await moored(), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    const end = (o: object = {}) => x.s.ask("work.turn", { project: "site", serial: x.row(W)!.serial, ...o }, "klaptop");
    expect(await end({ background: true })).toMatchObject({ result: {} });
    expect((await end()).result).toMatchObject({ words: expect.stringContaining(`${id} «Обойти столб»`) });
    await x.does(W, { do: "say", ticket: id, line: "жду сборку", in: "2h", or: "посмотрю сборку" });
    expect((await end()).result).toEqual({});
    x.heard();
    await x.run(Date.now() + 2 * HOUR + MIN);
    expect(x.heard()).toContainEqual({ to: W, text: expect.stringContaining("Срок пришёл: посмотрю сборку") });
    expect((await end()).result).toMatchObject({ words: expect.any(String) });
    expect((await end()).result).toEqual({});
    await x.run(Date.now() + 2 * HOUR + 2 * MIN);
    expect(await x.get(id)).toMatchObject({ state: "stuck" });
  });
  it("дело с to делает названная сессия: работника не открывают, руки она не занимает; ведущей дел не дают", async () => {
    const x = await moored({ pace: { size: 1 }, tags: [{ name: "road", lead: {} }] }, [session("talk@laptop", 5)]);
    const id = await x.does("talk@laptop", { do: "case", title: "Сама поправлю", to: "talk@laptop" });
    await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    expect(x.sent("notice")).toMatchObject([{ to: "talk@laptop", kind: "task", ticket: id }]);
    expect(x.sent("role.wake").map((f) => f.name).filter((n) => n !== "root")).toEqual(["site-y2"]);
    expect(await x.act("talk@laptop", { do: "case", title: "Дай ведущей", to: "road@laptop" })).toMatchObject({ ok: false, error: "not_given", why: expect.stringContaining('tag: "road"') });
  });
});

describe("поручения, вопросы, сроки", () => {
  // чьё: четвёртый круг совета — дело названной сессии доставалось той, что стояла на его месте
  it("дело отдали названной сессии, а её не стало раньше, чем дошли слова: прежней работнице его не отдают, слышит ведущая", async () => {
    const x = await moored({}, [session("other@laptop", 6)]), at = Date.now(), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    // дошли ли слова до названной, неизвестно
    const { answer } = x.s.state;
    x.s.state.answer = (f) => (f.type === "notice" ? { id: f.id!, type: "reply", ok: false, error: "timeout" } : answer(f));
    await x.does("root@laptop", { do: "task", ticket: id, to: "other@laptop", title: "возьми ты" });
    await x.run();
    x.s.state.answer = answer;
    x.s.state.sessions = x.s.state.sessions.filter((s) => s.callsign !== "other@laptop");
    await x.does("root@laptop", { do: "say", ticket: id, line: "это для other" });
    x.heard();
    await x.run(at + 10 * MIN);
    expect(await x.get(id)).toMatchObject({ state: "stuck", step: expect.stringContaining("сессии нет") });
    expect(x.heard().filter((h) => h.to === W && h.text.includes("возьми ты"))).toEqual([]);
    // новой не назвали — делает работник, а не та, которой нет
    await x.does("root@laptop", { do: "task", ticket: id, title: "доделай" });
    await x.run();
    expect(await x.get(id)).toMatchObject({ state: "go", who: W });
  });
  it("поручение: ввод от имени той, кто дала; ответ ей же; не то — та же сессия ещё раз", async () => {
    const x = await moored({}, [session("a@laptop", 5), session("b@laptop", 6), session("c@laptop", 7)]);
    const id = await x.does("a@laptop", { do: "task", to: "b@laptop", title: "Посчитай прогоны", gist: "за сутки" });
    await x.run();
    expect(x.sent("notice")).toMatchObject([{ from: "a@laptop", to: "b@laptop", kind: "task", ticket: id }]);
    await x.does("b@laptop", { do: "done", ticket: id, line: "40 прогонов" });
    x.s.seen.delivered.length = 0;
    await x.run();
    expect(x.sent("notice")).toMatchObject([{ from: "b@laptop", to: "a@laptop", kind: "result", ticket: id, text: expect.stringContaining("40 прогонов") }]);
    await x.does("a@laptop", { do: "task", ticket: id, title: "а за неделю?" });
    x.s.seen.delivered.length = 0;
    await x.run();
    expect(x.sent("notice")).toMatchObject([{ to: "b@laptop", kind: "task", text: expect.stringContaining("а за неделю?") }]);
    expect(await x.act("b@laptop", { do: "task", ticket: id, title: "не моё" })).toMatchObject({ error: "not_yours" });
    // вернули дважды, а первого машина не взяла: слышит оба. чьё: случайная проба 1 янв. 2027
    await x.does("b@laptop", { do: "done", ticket: id, line: "280" });
    await x.run();
    const { answer } = x.s.state;
    x.s.state.answer = (f) => (f.type === "notice" ? { id: f.id!, type: "reply", ok: false, error: "timeout", why: "ответа нет" } : answer(f));
    for (const title of ["без пустых", "и по машинам"]) { await x.does("a@laptop", { do: "task", ticket: id, title }); await x.run(); }
    x.s.state.answer = answer;
    x.heard();
    await x.run(Date.now() + 7 * MIN);
    expect(x.heard().filter((h) => h.to === "b@laptop")).toEqual([{ to: "b@laptop", text: expect.stringContaining("без пустых. и по машинам") }]);
    // отдали другой: ей — поручение целиком и что не так, прежней — «не доделывай»
    await x.does("a@laptop", { do: "task", ticket: id, to: "c@laptop", title: "а по дням?" });
    x.heard();
    await x.run();
    expect(x.heard().sort((a, b) => (a.to < b.to ? -1 : 1))).toEqual([{ to: "b@laptop", text: expect.stringContaining("не доделывай") }, { to: "c@laptop", text: expect.stringMatching(/за сутки[^]*а по дням\?/) }]);
  });
  it("эталон 14 · вопрос человеку со сроком: ответил — ответ спросившей; промолчал — названное умолчание; без срока сессия не спросит", async () => {
    const x = await moored({}, [session("a@laptop", 5)]), at = Date.now();
    expect(await x.act("a@laptop", { do: "task", to: "human", title: "Покупать реликвии?" })).toMatchObject({ error: "bad_input", why: expect.stringContaining("in и or") });
    const ask = { do: "task", to: "human", title: "Покупать реликвии?", options: ["Покупать", "Не покупать"], in: "2h", or: "не покупаю" };
    const one = await x.does("a@laptop", ask), two = await x.does("a@laptop", { ...ask, title: "Стереть старое?" });
    await x.run();
    expect((await x.page()).asks.map((q) => [q.title, q.state, q.options])).toEqual([["Покупать реликвии?", "you", ["Покупать", "Не покупать"]], ["Стереть старое?", "you", ["Покупать", "Не покупать"]]]);
    x.need(await x.s.ask("yard.do", { project: "site", do: "done", ticket: one, line: "Покупать" }));
    x.heard();
    await x.run();
    expect(x.heard()).toEqual([{ to: "a@laptop", text: expect.stringContaining("Покупать") }]);
    await x.run(at + 2 * HOUR + MIN);
    expect(x.heard()).toEqual([{ to: "a@laptop", text: expect.stringContaining("человек не возразил — делай, как сказала: не покупаю") }]);
    expect((await x.get(two)).end).toBe("done");
  });
  // чьё: проход автора 1 янв. 2027 — номер ввода шёл от слов, и машина приняла бы второй такой же ответ за повтор первого
  it("человек дважды промолчал на вопрос с одними словами: спросившая слышит оба раза", async () => {
    const x = await moored(), at = Date.now(), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    for (const h of [2, 4]) {
      await x.does("root@laptop", { do: "task", to: "human", ticket: id, title: "Обходить справа?", in: "1h", or: "обойду справа" });
      await x.run(at + h * HOUR);
    }
    expect(new Set(x.sent("role.wake").filter((f) => f.name === "root" && f.text!.includes("человек не возразил")).map((f) => f.uuid)).size).toBe(2);
  });
  it("ожидание себе: в свой час сессии скажут её слова; раньше — по команде", async () => {
    const x = await moored({}, [session("a@laptop", 5)]), at = Date.now();
    await x.does("a@laptop", { do: "task", to: "a@laptop", title: "жду CI", in: "3h", or: "проверю CI", when: { run: "ci", for: "10s", every: "5m" } });
    let ci = "75!рано";
    x.says.set("ci", () => ci);
    await x.run(at + 6 * MIN);
    expect(x.heard()).toEqual([]);
    ci = "зелёный";
    await x.run(at + 12 * MIN);
    expect(x.heard()).toEqual([{ to: "a@laptop", text: expect.stringContaining("условие выполнено раньше срока: зелёный") }]);
  });
});

describe("задача дочери", () => {
  const give = (x: Site, i: object, key = "klaptop") => x.s.ask("work.give", { project: "site", asker: "a@laptop", title: "Посчитай прогоны", text: "за сутки", ...i }, key);
  // чьё: стоп совета 1 янв. 2027
  it("о дочери говорит её машина, и обе — из этого проекта: чужой сессии задачи не дать", async () => {
    const alien = { spec: { name: "alien", cwd: "~", project: "other" } }, x = await moored({}, [session("a@laptop", 5), session("kid@laptop", 6), session("alien@laptop", 7, alien), session("far@server", 8)]);
    expect((await Promise.all([give(x, { to: "alien@laptop" }), give(x, { to: "kid@laptop", asker: "alien@laptop" }), give(x, { to: "far@server" }), give(x, { to: "kid@laptop" }, "kserver")])).map((r) => r.error)).toEqual(["not_given", "not_given", "forbidden", "forbidden"]);
    await x.run();
    expect(x.heard()).toEqual([]);
    for (const [to, key] of [["kid@laptop", "klaptop"], ["far@server", "kserver"]] as const) x.need(await give(x, { to }, key));
    await x.run();
    expect(x.sent("notice").map((f) => [f.from, f.to, f.kind])).toEqual([["a@laptop", "kid@laptop", "task"], ["a@laptop", "far@server", "task"]]);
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
  it("дело человека идёт первым; человек принимает целиком, не дожидаясь строк", async () => {
    const x = await moored({ pace: { size: 1 } });
    await x.does("root@laptop", { do: "case", title: "Первое по счёту" });
    const mine = x.need<{ id: string }>(await x.s.ask("yard.do", { project: "site", do: "case", title: "Моё" })).id;
    await x.run();
    expect(x.sent("role.wake").map((f) => f.name).filter((n) => n !== "root")).toEqual([mine]);
    x.need(await x.s.ask("yard.do", { project: "site", do: "done", ticket: mine, line: "вижу, хорошо" }));
    expect(await x.get(mine)).toMatchObject({ end: "done" });
  });
});

// чьё: приёмка запроса, 31 дек. 2026 — ответ человека закрывал всё дело, а те, чью задачу сняли, доделывали её впустую
describe("слово человека и снятая задача", () => {
  /** Человек сказал корневой сессии text: так его слово лежит в истории флота. */
  const wrote = (x: Site, text: string) => {
    const rest = x.s.state.net;
    x.s.state.net = (url, init) => {
      const u = new URL(url), p = u.searchParams;
      return u.host === "ch.test:8443" && (p.get("query") ?? "").includes("talk IN (SELECT talk") ? Response.json({ data: p.get("param_session") === "root@laptop" ? [{ data: JSON.stringify({ kind: "in", id: "m1", from: "pult~yuri@example.com", text }) }] : [] }) : rest(url, init);
    };
  };
  const human = (x: Site, fields: object) => x.s.ask("yard.do", { project: "site", ...fields });

  it("ведущая принесла ответ человека на вопрос дела: кончен вопрос, а не дело; работнику сказано остановиться, строку спросят после сдачи", async () => {
    const x = await moored({ ready: [{ text: "0 блокеров", ask: "session" }] }), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    x.heard();
    await x.does("root@laptop", { do: "task", to: "human", ticket: id, title: "Обходить справа?", in: "2h", or: "обойду справа" });
    await x.run();
    expect(x.heard()).toEqual([{ to: W, text: expect.stringContaining("Остановись: дело ждёт ответа") }]);
    wrote(x, "да, справа");
    await x.does("root@laptop", { do: "done", ticket: id, line: "обходить справа", word: { text: "да, справа" } });
    const c = await x.get(id);
    expect([c.state, c.tasks.at(-1)]).toEqual(["stuck", expect.objectContaining({ kind: "ask", who: YURI, end: "done", line: "обходить справа" })]);
    await x.does("root@laptop", { do: "task", ticket: id, title: "обойди справа" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "обошла" });
    await x.run();
    expect(await x.get(id)).toMatchObject({ state: "go", stage: "judge" });
  });

  // чьё: замечание совета 1 янв. 2027
  it("слово человека, по которому дали задачу дочери, — в деле от его имени; такого слова нет — отказ, и задачи нет", async () => {
    const x = await moored({}, [session("kid@laptop", 6)]), give = (text: string) => x.s.ask("work.give", { project: "site", to: "kid@laptop", asker: "root@laptop", title: "Посчитай прогоны", text: "за сутки", word: { text } }, "klaptop");
    wrote(x, "пусть дочь посчитает");
    const { id } = x.need<{ id: string }>(await give("пусть дочь"));
    expect((await x.get(id)).lines).toMatchObject([{ by: YURI, text: expect.stringContaining("Посчитай прогоны (сообщение m1 в разговоре root@laptop)") }]);
    wrote(x, "совсем другое");
    expect((await give("пусть дочь")).ok).toBe(false);
    expect(await x.db().all("SELECT n FROM cases")).toHaveLength(1);
  });
  // чьё: замечание совета 1 янв. 2027 — из зова исключали автора дела, и вопрос по его же делу человек не слышал
  it("вопрос по делу человека зовёт и его самого; задал вопрос он сам — его не зовут", async () => {
    const x = await moored(), id = x.need<{ id: string }>(await human(x, { do: "case", title: "Моё дело" })).id;
    await phones(x.s);
    await x.does("root@laptop", { do: "task", to: "human", ticket: id, title: "Обходить справа?", in: "2h", or: "обойду справа" });
    await x.run();
    expect(notes(x.s).map(([chat]) => chat).sort()).toEqual([PHONE, ANYA]);
    x.s.seen.net.length = 0;
    x.need(await human(x, { do: "task", to: "human", title: "Кто возьмёт выкладку?" }));
    await x.run();
    expect(notes(x.s).map(([chat]) => chat)).toEqual([ANYA]);
  });

  it("дело отдали другой сессии — прежней сказано не доделывать, и сдать его она уже не может", async () => {
    const x = await moored({}, [session("b@laptop", 6)]), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    x.heard();
    await x.does("root@laptop", { do: "task", ticket: id, to: "b@laptop", title: "возьми ты" });
    await x.run();
    expect(x.heard().sort((a, b) => (a.to < b.to ? -1 : 1))).toEqual([{ to: "b@laptop", text: expect.stringContaining("возьми ты") }, { to: W, text: expect.stringContaining("эту не доделывай") }]);
    expect((await x.act(W, { do: "done", ticket: id, line: "обошла" })).error).toBe("not_yours");
  });

  it.each([["закрыл", { do: "done", line: "уже знаю: 41" }, "человек закрыл: уже знаю: 41"], ["снял", { do: "drop", line: "не нужно" }, "снято: не нужно"]])("человек %s чужое поручение: давшая получает ответ, делавшая — слово остановиться", async (_what, fields, answer) => {
    const x = await moored({}, [session("a@laptop", 5), session("b@laptop", 6)]), id = await x.does("a@laptop", { do: "task", to: "b@laptop", title: "посчитай прогоны" });
    await x.run();
    x.heard();
    x.need(await human(x, { ticket: id, ...fields }));
    await x.run();
    expect(x.heard().sort((p, q) => (p.to < q.to ? -1 : 1))).toEqual([{ to: "a@laptop", text: expect.stringContaining(answer) }, { to: "b@laptop", text: expect.stringMatching(/не нужно/) }]);
  });
});

// чьё: приёмка запроса, 31 дек. 2026 — на рабочем флоте три проекта с «y» в имени: их дела ждали бы друг друга вечно
it("дело ждёт другое у проекта, в чьём имени есть «y»: полный номер и короткий; то кончено — и это готово", async () => {
  const P = "pmy0yard", x = await moored({}, [], P), open = (title: string, o: object = {}) => x.does("root@laptop", { do: "case", title, ...o }), over = async (id: string) => x.does(`${id}@laptop`, { do: "done", ticket: id, line: "сделала" });
  const [one, two] = [await open("Первое"), await open("Второе")], full = await open("Ждёт первого", { ready: [{ text: "кончено", ask: one }] }), short = await open("Ждёт второго", { ready: [{ text: "кончено", ask: "y2" }] });
  await x.run();
  for (const id of [full, short]) await over(id);
  await x.run();
  expect([one, two, ...(await Promise.all([full, short].map(async (id) => (await x.get(id)).ready[0]!.note)))]).toEqual([`${P}-y1`, `${P}-y2`, "ещё не кончено", "ещё не кончено"]);
  for (const id of [one, two]) await over(id);
  await x.run();
  expect([(await x.get(full)).end, (await x.get(short)).end]).toEqual(["done", "done"]);
});

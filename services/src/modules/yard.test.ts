// Эталоны Верфи на записях и часах: ход дела от заведения до присмотра, руки, приёмка, молчание, сводки. Номера — дизайна page/d-workshop-lead.
// чьё: 1, 2, 11, 14 — слово владельца; 6, 10 — факт; остальное — дизайн, принятый словом «делай».
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOUR, MIN, moored, number, session, serial, type Site, YURI } from "../../test/yard.ts";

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
  it("поручение: ввод от имени той, кто дала; ответ ей же; не то — та же сессия ещё раз", async () => {
    const x = await moored({}, [session("a@laptop", 5), session("b@laptop", 6)]);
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

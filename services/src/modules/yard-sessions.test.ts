// Верфь и сессии: кого открывают, будят и укладывают, что делать с потерянным ответом машины и с ходом без решения. Номера — дизайна page/d-workshop-lead.
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOUR, MIN, moored, read, session, type Site, site, YURI } from "../../test/yard.ts";

const W = "site-y1@laptop";
afterEach(() => vi.useRealTimers());
/** непрочитанное — в ответе на строку или срок */
const fresh = (text: string) => ({ sign: "новые слова", text: expect.stringContaining(text) });
describe("сессии", () => {
  // чьё: восьмой круг совета, 1 янв. 2027, 43 — картина отстаёт: имя заняла другая между выбором и доставкой, и задачу прочла она
  // чьё: девятый круг совета, 1 янв. 2027, 84 и 86 — номер тот же, а проект сменился, пока кадр шёл
  it("адресат ушла в другой проект, пока кадр шёл: задачи она не получает, и работницу не убирают", async () => {
    const x = await moored({}, [session("helper@laptop", 7)]), { deliver } = x.s.platform, W = "site-y2@laptop";
    x.s.state.projects.push({ ...x.s.state.projects[0]!, id: "other" });
    const gone = (type: string, who: string) => void (x.s.platform.deliver = async (fleet, f) => { if (f.type === type && f.to === who) x.s.platform.deliver = deliver, x.put(who, { spec: { ...x.row(who)!.spec, project: "other" } }); return deliver(fleet, f); });
    const id = await x.does("root@laptop", { do: "task", to: "helper@laptop", title: "План работы" });
    gone("notice", "helper@laptop");
    await x.run();
    expect(x.m.read.some((r) => r.to === "helper@laptop")).toBe(false);
    await x.run(Date.now() + 10 * MIN);
    expect((await x.get(id)).end).toBe("dropped");
    const deed = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    gone("session.remove", W);
    await x.does(W, { do: "done", ticket: deed, line: "обходит", links: [] });
    await x.run(Date.now() + 2 * HOUR);
    expect(x.row(W)?.spec.project).toBe("other");
  });
  it("имя адресата заняла другая, пока задача шла: ей задачи не дают, а давшей говорят", async () => {
    const x = await moored({}, [session("helper@laptop", 7)]), { deliver } = x.s.platform, id = await x.does("root@laptop", { do: "task", to: "helper@laptop", title: "План работы" });
    x.s.platform.deliver = async (fleet, f) => { if (f.type === "notice") x.s.platform.deliver = deliver, x.put("helper@laptop", session("helper@laptop", 8)); return deliver(fleet, f); };
    await x.run();
    await x.run(Date.now() + 10 * MIN);
    expect([x.m.read.some((r) => r.to === "helper@laptop"), (await x.get(id)).end]).toEqual([false, "dropped"]);
  });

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
    ["ответ человека", { to: "human", title: "Покупать реликвии?", in: "9h", or: "не покупаю" }, async (x: Site, id: string) => void x.need(await x.answers(id, "Покупать")), "Покупать"],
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
    await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7"] });
    x.broken.set("notice", "машина не на связи");
    await x.run();
    await x.run(at + 70 * MIN);
    expect([x.sent("session.stop"), x.row(W)!.state]).toEqual([[], "idle"]);
    x.broken.clear();
    x.heard();
    await x.run(at + 82 * MIN);
    expect(x.heard().filter((h) => h.to === W)).toEqual([{ to: W, text: expect.stringContaining("«нет»: team/site#7: закрыт без слияния") }]);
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
      "ведущая тем временем дала другую задачу, а пришедшая %s о прежней: новые слова везут сейчас же, они и в ответе, ни сдачи, ни срока прежнего нет, и по ним она сдаёт", async (_what, f) => {
        const { x, at, id } = await lost();
        await x.does("root@laptop", { do: "task", ticket: id, title: "чини окно" });
        x.broken.set("notice", "нет связи");
        await x.run();
        x.broken.clear();
        x.heard();
        // чьё: слово ведущей проекта 2 янв. 2027 (y106) — строке и сроку новые слова не помеха
        expect(await x.act(W, { ticket: id, ...f })).toMatchObject(f.do === "done" || "in" in f ? { ok: false, error: "changed", why: expect.stringContaining("чини окно") } : { ok: true, result: { notes: [fresh("чини окно")] } });
        expect(x.heard()).toEqual([{ to: W, text: expect.stringContaining("чини окно") }]);
        expect(await x.get(id)).toMatchObject({ state: "go", tasks: [{ end: "lost" }, { text: "чини окно" }] });
        await x.does(W, { do: "done", ticket: id, line: "починила окно", links: [] });
        await x.run(at + 20 * MIN);
        expect((await x.get(id)).end).toBe("done");
      });
    it("она упала: её поднимают один раз; не поднялась — дело у ведущей, а не в вечном повторе", async () => {
      const { x, at, id } = await lost();
      x.put(W, { state: "failed" });
      x.broken.set("session.start", "open_failed: процесс не поднялся");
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
    x.need(await x.answers(two, "ключом"));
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
    expect(await x.act(W, { do: "say", ticket: id, line: "смотрю" })).toMatchObject({ ok: true, result: { notes: [fresh("Срок пришёл: проверю ещё раз")] } });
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
      const step = [{ do: "say", ticket: id, line: "дверь открыта" }, { do: "edit", ticket: id, gist: "дверь" }, { do: "done", ticket: id, line: "дверь готова", links: [] }];
      for (const call of step) expect([words, (await x.act(W, call, true)).error]).toEqual([words, call.do === "say" ? undefined : "changed"]);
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
  /** ввод она читает только после хода, как на Gemini: задачу сменили (to — отдали другой) посреди него */
  const late = async (to?: string) => {
    const x = await moored({}, [session("helper@laptop", 6)]), ticket = await x.does("root@laptop", { do: "case", title: "Открыть дверь" });
    await x.run();
    Object.assign(x.m.speed, { turn: Infinity, take: 10 * HOUR });
    x.m.acts(W);
    const boss = async (f: object) => { await x.does("root@laptop", { ticket, ...f }); x.m.ends("root@laptop"); await x.run(); };
    await boss({ do: "task", title: "дверь не трогай, чини окно", ...(to ? { to } : {}) });
    return { x, ticket, boss, act: (f: object) => x.act(W, { ticket, ...f }, true), code: (q: object) => /ticket: "([^"]+\+[^"]+)"/.exec(JSON.stringify(q).replaceAll('\\"', '"'))![1]! };
  };
  const NEW = { ok: false, error: "changed", why: expect.stringContaining("чини окно") }, DONE = { do: "done", line: "дверь открыта", links: [] };
  // чьё: первые часы большого проекта на Верфи, 2 янв. 2027 (y106) — половина отказов: сессия на Gemini читает ввод после хода и до его конца, двадцать минут, не могла ни сказать строки, ни назвать часа
  it("ввод читают только после хода: строка ложится сразу, и новая задача — в ответе; срок о прежней на неё не ложится, а с кодом — сразу", async () => {
    const { x, ticket, act, code } = await late(), wait = { do: "say", line: "сборка в очереди", in: "5h", or: "проверю" }, till = async () => (await x.get(ticket)).tasks.at(-1)!.till;
    const said = await act({ do: "say", line: "сборка идёт" });
    expect(said).toMatchObject({ ok: true, result: { notes: [fresh("чини окно")] } });
    expect([await act(wait), await act(wait), await till()]).toEqual([expect.objectContaining(NEW), expect.objectContaining(NEW), undefined]);
    expect([(await act({ ...wait, ticket: code(said) })).ok, await till()]).toEqual([true, expect.any(Number)]);
    expect((await act({ ...DONE, line: "окно цело" })).ok).toBe(true);
  });
  // чьё: стопы совета prod181, 2 янв. 2027 — Astra 211, Neon и Opus S1, S2, S5: ответ с отказом потерялся, и дословный повтор закрывал новую задачу прежней сдачей
  it("повтор без кода из ответа не проходит, сколько ни зови; отказ по полю слов не снимает; пришло ещё слово — код уже другой", async () => {
    const { x, ticket, boss, act, code } = await late();
    for (const f of [DONE, DONE, { do: "edit", gist: "дверь" }, { do: "drop", line: "дверь открыта" }, { do: "drop", line: "дверь открыта" }]) expect(await act(f)).toMatchObject(NEW);
    const first = code(await act(DONE));
    expect(await act({ ...DONE, ticket: first, links: ["не правка"] })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await act(DONE)).toMatchObject(NEW);
    await boss({ do: "say", line: "и раму тоже" });
    const more = await act({ ...DONE, ticket: first });
    expect(more).toMatchObject({ ...NEW, why: expect.stringMatching(/чини окно[^]*и раму тоже/) });
    expect((await act({ ...DONE, ticket: code(more), line: "окно и рама" })).ok).toBe(true);
    expect((await x.get(ticket)).tasks.at(-1)).toMatchObject({ end: "done", line: "окно и рама" });
  });
  it("задачу тем временем отдали другой: срок прежней ложится на её задачу, и ответ говорит, на чью и какую", async () => {
    const { act } = await late("helper@laptop");
    expect(await act({ do: "say", in: "5h", or: "проверю дверь" })).toMatchObject({ ok: true, result: { notes: [{ sign: "чужая задача", text: expect.stringMatching(/helper@laptop: «.*чини окно/) }] } });
  });
  it("срок поверх непрочитанных слов не усыпляет: кончился ход — она их читает", async () => {
    const x = await moored(), id = await x.does("root@laptop", { do: "case", title: "Открыть дверь" });
    await x.run();
    Object.assign(x.m.speed, { turn: Infinity, take: 10 * HOUR });
    x.m.acts(W);
    await x.does("root@laptop", { do: "say", ticket: id, line: "ключ под ковром" });
    x.m.ends("root@laptop");
    await x.run();
    x.need(await x.act(W, { do: "say", ticket: id, in: "9h", or: "проверю" }, true));
    await x.run(Date.now() + 2 * HOUR);
    Object.assign(x.m.speed, { turn: 1_000, take: 1_000 });
    x.m.ends(W);
    await x.run();
    expect([x.m.read.filter((r) => r.to === W && String(r.frame.text).includes("ключ под ковром")).length, x.row(W)!.state]).toEqual([1, "idle"]);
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
  // чьё: правило третьего круга — итог обращения пишут, только если везли ещё то, что в записях
  it("пока ответ машины шёл, у работницы пришёл срок, а поручение дали заново и снова сдали: слова срока и второй ответ доходят", async () => {
    const x = await moored({}, [session("helper@laptop", 6)]), id = await x.does("root@laptop", { do: "task", to: "helper@laptop", title: "Посчитай прогоны" });
    await x.run();
    x.late.set("notice", async (f) => {
      if ((f as { kind?: string }).kind !== "result") return;
      x.late.clear();
      await x.does("root@laptop", { do: "task", ticket: id, title: "не то: посчитай дубли" });
      expect(await x.act("helper@laptop", { do: "say", ticket: id, line: "всё сказала" })).toMatchObject({ result: { notes: [fresh("посчитай дубли")] } });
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
    x.need(await x.answers(id, "сноси"));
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
  // чьё: стоп совета 1 янв. 2027 — часа у давно открытых сессий и у машин на прежней сборке не было, и помеченных не трогали вовсе. Снят в тот же день (y20, нашла ведущая): машины час уже
  // называют, нет его у тех, кому человек писал раньше, — во флоте 52 сессии, у следующего проекта 14, — и о задаче без ответа им не сказал бы никто
  it("пометка «с человеком» стоит, а часа его слова нет — говорил он давно: ход возвращают словами, а молчит час — уложена", async () => {
    const x = await moored({}, [session("coder@laptop", 7, { by: ".workshop", spec: { name: "coder", cwd: "~", human: YURI } })]), at = Date.now();
    const errand = await x.does("root@laptop", { do: "task", to: "coder@laptop", title: "Посчитай прогоны" });
    await x.run();
    expect((await x.ends("coder@laptop")).words).toContain("Посчитай прогоны");
    await x.does("coder@laptop", { do: "say", ticket: errand, line: "считаю", in: "3h", or: "досчитаю" });
    await x.run(at + 50 * MIN);
    expect(x.row("coder@laptop")!.state).toBe("idle");
    await x.run(at + 90 * MIN);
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
  it("дело с to делает названная сессия: работника не открывают, руки она не занимает; ведущей — тоже", async () => {
    const x = await moored({ pace: { size: 1 }, tags: [{ name: "road", lead: {} }] }, [session("talk@laptop", 5)]);
    const id = await x.does("talk@laptop", { do: "case", title: "Сама поправлю", to: "talk@laptop" });
    await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    expect(x.sent("notice")).toMatchObject([{ to: "talk@laptop", kind: "task", ticket: id }]);
    expect(x.sent("role.wake").map((f) => f.name).filter((n) => n !== "root")).toEqual(["site-y2"]);
    const own = [await x.does("talk@laptop", { do: "case", title: "Поправь ряд", to: "road@laptop" }), await x.does("road@laptop", { do: "case", title: "Сделаю сама", tag: "road", to: "road@laptop" }), await x.does("talk@laptop", { do: "task", to: "road@laptop", title: "Посчитай столбы" })];
    await x.run();
    // поручение приходит сразу, дела — по одному: пока оно в руках, ждут её, и она это видит
    const now = () => Promise.all(own.map(async (t) => { const c = await x.get(t); return [c.state, c.who ?? c.step]; }));
    expect(await now()).toEqual([["next", "ждёт road@laptop"], ["next", "ждёт road@laptop"], ["go", "road@laptop"]]);
    expect(x.need<{ mine: { id: string }[] }>(await x.as("road@laptop", "yard.get")).mine.map((c) => c.id)).toEqual(own);
    await x.does("road@laptop", { do: "done", ticket: own[2], line: "12" });
    await x.run();
    expect(await now()).toEqual([["go", "road@laptop"], ["next", "ждёт road@laptop"], ["over", "сделано"]]);
  });
  // чьё: живая проверка у POE2 2 янв. 2027 (y123) — 52 дела из 87, что отдали другой, пришли ей от имени завёвшей
  it("завела одна, отдала другая: ввод — от Верфи, и давшая названа в самих словах; с кем назвали сразу — от завёвшей", async () => {
    const x = await moored({}, [session("talk@laptop", 5), session("build@laptop", 6)]), from = (to: string) => x.sent("notice").flatMap((f) => (f.to === to ? f.from : [])), id = await x.does("talk@laptop", { do: "case", title: "Обойти столб", to: "talk@laptop" });
    await x.run();
    expect(from("talk@laptop")).toEqual(["talk@laptop"]);
    await x.does("root@laptop", { do: "task", ticket: id, to: "build@laptop", line: "обойди слева" });
    await x.run();
    expect([from("build@laptop"), read(x, "build@laptop").includes("Сейчас: root@laptop: обойди слева")]).toEqual([[".yard"], true]);
  });
  // чьё: стоп совета 1 янв. 2027 — побудка ведущей уходила сессии другого проекта
  it("имя ведущей занято сессией другого проекта: применение об этом говорит, чужая ничего не слышит; освободили имя — своя открыта", async () => {
    const x = await site({ tags: [{ name: "build", lead: {} }] }, [session("build@laptop", 2, { spec: { name: "build", cwd: "~", project: "other" } })]), notes = x.need<{ notes?: { sign: string; text: string }[] }>(await x.apply({ move: true })).notes;
    expect(notes?.find((n) => n.sign === "имя занято")?.text).toMatch(/build.*build@laptop — сессия проекта other/);
    await x.run();
    expect(x.m.read.filter((r) => r.to === "build@laptop")).toEqual([]);
    x.m.answer({ type: "session.remove", id: "r", to: "build@laptop", from: YURI });
    await x.run(Date.now() + 20 * MIN);
    expect(x.row("build@laptop")).toMatchObject({ by: ".yard", spec: { project: "site" } });
  });
  it("сессию с задачей перевели в другой проект: для этого её больше нет — слов ей не шлют, давшая и ведущая узнают сразу", async () => {
    const H = "helper@laptop", x = await moored({}, [session(H, 6)]), at = Date.now(), errand = await x.does("root@laptop", { do: "task", to: H, title: "Посчитай прогоны" }), id = await x.does("root@laptop", { do: "case", title: "Обойти столб", to: H });
    await x.run();
    x.put(H, { spec: { ...x.row(H)!.spec, project: "other" } });
    x.m.read.length = 0;
    await x.does("root@laptop", { do: "say", ticket: id, line: "дверь не трогай" });
    await x.run(at + 20 * MIN);
    await x.run();
    expect([x.m.read.filter((r) => r.to === H), (await x.get(errand)).end, (await x.get(id)).state]).toEqual([[], "dropped", "stuck"]);
    expect(x.m.read.filter((r) => r.to === "root@laptop").map((r) => r.frame.text).join("\n")).toMatch(/Посчитай прогоны[^]*ответа не будет/);
  });
});

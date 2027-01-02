// Верфь, поручения, вопросы человеку и сроки; слово человека и снятая задача. Номера — дизайна page/d-workshop-lead.
// чьё: 14 — слово владельца; остальное — дизайн, принятый словом «делай».
import { afterEach, describe, expect, it, vi } from "vitest";
import { ANYA, notes, phones, YURI as PHONE } from "../../test/coders.ts";
import { HOUR, MIN, moored, session, type Site, YURI } from "../../test/yard.ts";

const W = "site-y1@laptop";
afterEach(() => vi.useRealTimers());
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
    expect(x.heard().filter((h) => h.to === W && h.text.includes("Сейчас: возьми ты"))).toEqual([]);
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
    // вернули дважды, а первого машина не взяла: слышит оба. чьё: случайная проба 1 янв. 2027
    await x.does("b@laptop", { do: "done", ticket: id, line: "280" });
    await x.run();
    const { answer } = x.s.state;
    x.s.state.answer = (f) => (f.type === "notice" ? { id: f.id!, type: "reply", ok: false, error: "timeout", why: "ответа нет" } : answer(f));
    for (const title of ["без пустых", "и по машинам"]) { await x.does("a@laptop", { do: "task", ticket: id, title }); await x.run(); }
    x.s.state.answer = answer;
    x.heard();
    await x.run(Date.now() + 7 * MIN);
    expect(x.heard().filter((h) => h.to === "b@laptop")).toEqual([{ to: "b@laptop", text: expect.stringContaining("без пустых. Следом сказано: и по машинам") }]);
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
    x.need(await x.answers(one, "Покупать"));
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
  // чьё: случайная проба 1 янв. 2027
  it("слово о поручении не успело дойти, оно кончилось, а давшая вернула его той же сессии: слово та прочтёт, и один раз", async () => {
    const H = "helper@laptop", x = await moored({}, [session(H, 6)]), id = await x.does("root@laptop", { do: "task", to: H, title: "Посчитай заказы" });
    await x.run();
    x.broken.set("notice", "Host обновляется");
    x.need(await x.s.ask("yard.do", { project: "site", do: "say", ticket: id, line: "семнадцатый не считай" }));
    await x.run();
    await x.does("root@laptop", { do: "drop", ticket: id, line: "пока не нужно" });
    await x.run();
    x.broken.clear();
    x.heard();
    await x.does("root@laptop", { do: "task", ticket: id, title: "всё-таки посчитай" });
    await x.run(Date.now() + 13 * MIN);
    expect(x.heard().filter((h) => h.to === H && h.text.includes("семнадцатый не считай"))).toHaveLength(1);
  });
  it("ожидание себе: в свой час сессии скажут её слова; раньше — по команде", async () => {
    const x = await moored({}, [session("a@laptop", 5)]), at = Date.now();
    // прежний вызов: в for писали, сколько ждать, и каждый девятый получал отказ; предел запуска от него не зависит
    await x.does("a@laptop", { do: "task", to: "a@laptop", title: "жду CI", in: "3h", or: "проверю CI", when: { run: "ci", for: "3h", every: "5m" } });
    let ci = "75!рано";
    x.says.set("ci", () => ci);
    await x.run(at + 6 * MIN);
    expect(x.heard()).toEqual([]);
    ci = "зелёный";
    await x.run(at + 12 * MIN);
    expect(x.sent("shell.run")).toMatchObject([{ script: "ci", timeout: 90 }]);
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
    await x.does("root@laptop", { do: "done", ticket: id, line: "обходить справа", word: { text: "да, справа" }, question: (await x.get(id)).tasks.at(-1)!.question });
    const c = await x.get(id);
    expect([c.state, c.tasks.at(-1)]).toEqual(["next", expect.objectContaining({ kind: "ask", who: YURI, end: "done", line: "обходить справа" })]);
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
  // чьё: дело pmx6r0757-y87 — владелец дал задание через ведущую соседнего проекта, а в деле осталась строка от имени сессии
  it("слово, сказанное сессии другого проекта: участника обоих — строкой от его имени, в ответе только названное; прочее — один и тот же отказ, и дела нет", async () => {
    const far = (name: string, n: number, project: string) => session(`${name}@laptop`, n, { spec: { name, cwd: "~", project } }), x = await moored({}, [session("kid@laptop", 5), far("far", 6, "other"), far("shut", 7, "closed")]);
    x.s.state.projects.push({ id: "other", name: "Другой", members: [YURI, "~boris@example.com"] }, { id: "closed", name: "Закрытый", members: ["~boris@example.com"] });
    const rest = x.s.state.net, asked: string[] = [], said = (id: string, from: string, text: string) => ({ kind: "in", id, from: `pult${from}`, text });
    const TALK = [
      said("m1", "~boris@example.com", "Бориса не слушай никогда"), said("m2", "~anya@example.com", "Аня просит дверь сюда"), said("m3", YURI, "Обойди столб справа, а ключ от склада у Пети"), said("m4", YURI, "Да"),
      { kind: "mark", what: "answer", id: "q1", by: `pult${YURI}`, asked: { q: { id: "q1", kind: "question", text: "Какой склад?", input: { questions: [{ question: "Какой склад?" }] } }, answer: { answers: { "Какой склад?": "северный" } } } },
    ];
    x.s.state.net = (url, init) => {
      const u = new URL(url), p = u.searchParams;
      if (u.host !== "ch.test:8443" || !(p.get("query") ?? "").includes("talk IN (SELECT talk")) return rest(url, init);
      asked.push(p.get("param_session")!);
      return Response.json({ data: TALK.map((r) => ({ data: JSON.stringify(r) })) });
    };
    const bring = (text: string, who = "far@laptop") => x.act("root@laptop", { do: "case", title: "Обойти столб", gist: "Столб обходить справа", word: { text, session: who } });
    const got = x.need<{ id: string; said: unknown }>(await bring("обойди столб справа а"));
    expect(got.said).toEqual({ by: YURI, text: "обойди столб справа а" });
    expect((await x.get(got.id)).lines).toMatchObject([{ by: YURI, text: "Столб обходить справа (сообщение m3 в разговоре far@laptop)" }]);
    // не участник этого проекта, не участник того, не с начала, вопрос сессии, не сказано вовсе; короткое начало подошло бы к любому его «да»
    const whys = new Set<string>();
    for (const text of ["Бориса не слушай никогда", "Аня просит дверь сюда", "ключ от склада у", "Какой склад северный", "чего не было в разговоре", "да", "обойди столб"]) { const r = await bring(text); expect(r).toMatchObject({ ok: false, error: "no_word" }); whys.add(r.ok ? "" : r.why!); }
    expect(whys.size).toBe(1);
    // общих людей нет или нет такой сессии: историю не спрашивают
    asked.length = 0;
    for (const who of ["shut@laptop", "gone@laptop"]) { const r = await bring("обойди столб справа а", who); expect(r).toMatchObject({ ok: false, error: "no_word" }); whys.add(r.ok ? "" : r.why!.replace(who, "far@laptop")); }
    expect([asked, whys.size]).toEqual([[], 1]);
    expect(await x.db().all("SELECT n FROM cases")).toHaveLength(1);
    // и задача дочери — тем же правилом
    const given = x.need<{ id: string }>(await x.s.ask("work.give", { project: "site", to: "kid@laptop", asker: "root@laptop", title: "Посчитай столбы", text: "за сутки", word: { text: "обойди столб справа а", session: "far@laptop" } }, "klaptop"));
    expect((await x.get(given.id)).lines).toMatchObject([{ by: YURI }]);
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

  it.each([["закрыл", { do: "done", all: true, line: "уже знаю: 41" }, "человек закрыл: уже знаю: 41"], ["снял", { do: "drop", line: "не нужно" }, "снято: не нужно"]])("человек %s чужое поручение: давшая получает ответ, делавшая — слово остановиться", async (_what, fields, answer) => {
    const x = await moored({}, [session("a@laptop", 5), session("b@laptop", 6)]), id = await x.does("a@laptop", { do: "task", to: "b@laptop", title: "посчитай прогоны" });
    await x.run();
    x.heard();
    x.need(await human(x, { ticket: id, ...fields }));
    await x.run();
    expect(x.heard().sort((p, q) => (p.to < q.to ? -1 : 1))).toEqual([{ to: "a@laptop", text: expect.stringContaining(answer) }, { to: "b@laptop", text: expect.stringMatching(/не нужно/) }]);
  });
});

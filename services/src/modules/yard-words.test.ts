// Верфь, слова и добавленная работа: сказанное о деле доходит до той, кто его делает, а работа, прибавленная сданному или сделанному, не пропадает.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cut, FILE, HOUR, MIN, moored, number, session, type Site, YURI } from "../../test/yard.ts";
import { placeOf } from "./yard/base.ts";
import { landed, pr } from "./yard/events.ts";

const W = "site-y1@laptop";
afterEach(() => vi.useRealTimers());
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

// чьё: седьмой круг совета
describe("сказано дважды, слито, ждут слитого", () => {
  const R = "root@laptop", HUMAN = { text: "человек принял", ask: "human" }, read = (x: Site, who = W) => (x.row(who), x.m.read.filter((r) => r.to === who).map((r) => r.frame.text).join("\n"));
  const open = (x: Site, title: string, o: object = {}) => x.does(R, { do: "case", title, ...o }), hands = (x: Site, id: string, o: object = {}) => x.does(`${id}@laptop`, { do: "done", ticket: id, line: "готово", links: [], ...o });
  /** Часы идут: прошло столько минут, и всё, что к ним пришло, сделано. */
  const later = async (x: Site, min: number) => { for (const ms of [min * MIN, 5]) await x.run(Date.now() + ms); };
  const merges = (x: Site, ticket: string, into: string, who = R) => x.act(who, { do: "drop", ticket, into, line: "одна причина" });

  it.each(["рук нет", "подряд", "машина не взяла", "и не сдавала"] as const)("ведущая дважды сказала, что делать, раньше, чем дошло первое, — %s: работница читает оба, по порядку и одной задачей", async (why) => {
    const x = await moored({ pace: { size: 1 } }), id = await open(x, "Дом", { ready: [HUMAN] }), task = (title: string) => x.does(R, { do: "task", ticket: id, title });
    await x.run();
    if (why !== "и не сдавала") await hands(x, id);
    await x.run();
    const other = why === "рук нет" ? await open(x, "Забор") : undefined;
    await x.run();
    x.m.read.length = 0;
    if (why === "машина не взяла" || why === "и не сдавала") x.broken.set("notice", "Host обновляется");
    await task("почини окно");
    if (why !== "подряд") await later(x, 1);
    x.broken.clear();
    await task("почини крышу");
    if (other) await hands(x, other);
    await later(x, 20);
    expect(read(x).match(/Сейчас: .*/g)).toEqual(["Сейчас: почини окно. Следом сказано: почини крышу"]);
  });
  it("задачу с «нет» приёмки машина не взяла, а ведущая сказала своё: «нет» доходит вместе с её словами, и один раз", async () => {
    const x = await moored(), id = await open(x, "Дом", { ready: [HUMAN] });
    await x.run();
    await hands(x, id);
    await x.run();
    x.m.read.length = 0;
    x.broken.set("notice", "Host обновляется");
    x.need(await x.s.ask("yard.do", { project: "site", do: "done", ticket: id, no: true, line: "дверь скрипит" }));
    await later(x, 1);
    x.broken.clear();
    await x.does(R, { do: "task", ticket: id, title: "почини крышу" });
    await later(x, 20);
    expect(read(x).match(/Сейчас: .*/g)).toEqual(["Сейчас: строка «человек принял» — «нет»: дверь скрипит. Исправь и сдай снова. Следом сказано: почини крышу"]);
  });
  it("дело ждёт другого, а то слили, и не раз: слово — за последним основным, и правка, названная дублю потом, этого не сбивает", async () => {
    const x = await moored(), [dup, mid, main] = [await open(x, "Дубль", { in: "9h" }), await open(x, "И он дубль", { in: "9h" }), await open(x, "Основное")], waits = await open(x, "Ждёт дубля", { ready: [{ text: "дубль кончен", ask: dup }] });
    await x.run();
    await hands(x, waits);
    for (const [a, b] of [[dup, mid], [mid, main]] as const) x.need(await merges(x, a, b));
    await pr(x.s.env, x.outside, x.s.fleet, "site", { pr: "team/site#9", outcome: "merged", body: `Закрывает: ${dup}`, by: "rev" } as Parameters<typeof pr>[4], "t1");
    await later(x, 31);
    expect([(await x.get(dup)).step, (await x.get(waits)).ready]).toEqual([`дубль ${mid}`, [expect.objectContaining({ word: "early", note: "ещё не кончено" })]]);
    await hands(x, main);
    await later(x, 1);
    expect([(await x.get(main)).end, (await x.get(waits)).end]).toEqual(["done", "done"]);
  });
  it.each([["которое ждёт дубля", true], ["которого ждал дубль", false]] as const)("дубль слит с делом, %s: само себя дело не ждёт — строка снята, прочее цело", async (_, awaits) => {
    const x = await moored(), one = await open(x, "Крыльцо"), two = await open(x, "Дверь", { in: "9h", ready: [{ text: "крыльцо готово", ask: one }, HUMAN] }), [dup, into] = awaits ? [one, two] : [two, one];
    await x.run();
    x.need(await merges(x, dup, into));
    expect((await x.get(into)).ready.map((l) => l.text)).toEqual(["человек принял"]);
    await x.does(R, { do: "task", ticket: into, title: "доделай" });
    await x.run();
    await hands(x, into);
    await x.run();
    x.need(await x.s.ask("yard.do", { project: "site", do: "done", ticket: into, line: "да" }));
    await x.run();
    expect((await x.get(into)).end).toBe("done");
  });
  it("кольцо через слитое: дело, которого ждёт основное, само ждёт дубля — слияние отказано, и всё цело", async () => {
    const x = await moored(), [dup, mid] = [await open(x, "Дубль", { in: "9h" }), await open(x, "Ждёт дубля", { in: "9h" })], into = await open(x, "Ждёт среднего", { in: "9h", ready: [{ text: "среднее готово", ask: mid }] });
    await x.does(R, { do: "edit", ticket: mid, ready: [{ text: "дубль готов", ask: dup }] });
    expect(await merges(x, dup, into)).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining(`${into} → ${mid} → ${into}`) });
    expect((await x.get(dup)).state).toBe("wait");
  });
  it("дубль — это его основное: действие по его номеру называет основное, событие с его ключом ложится туда, «Закрывает» о нём — правка основного", async () => {
    const x = await moored(), place = placeOf(x.s.env, x.outside, x.s.fleet, "site"), e = { key: "nightly", title: "Ночная упала", text: "ночная упала: сборка", by: ".builds" }, main = await open(x, "Сборка падает"), { id: dup } = await landed(place, "project", e);
    await x.run();
    x.need(await merges(x, dup, main));
    for (const f of [{ do: "say", line: "нашла причину" }, { do: "task", title: "доделай" }, { do: "edit", gist: "не то" }, { do: "done", line: "готово", links: [] }, { do: "drop", line: "не нужно" }]) expect(await x.act(R, { ticket: dup, ...f }), f.do).toMatchObject({ ok: false, error: "closed", why: expect.stringContaining(`слито с ${main}`) });
    // а ждать дубля можно — ждут основного; и правка строк, где он назван давно, проходит
    const waits = await open(x, "Ждёт ночной", { in: "9h", ready: [{ text: "ночная чинена", ask: dup }] });
    await x.does(R, { do: "edit", ticket: waits, ready: [{ text: "ночная чинена", ask: dup }, HUMAN] });
    expect(await landed(place, "project", { ...e, text: "ночная упала: память" })).toEqual({ id: main, note: true });
    await pr(x.s.env, x.outside, x.s.fleet, "site", { pr: "team/site#9", outcome: "merged", body: `Закрывает: ${dup}`, by: "rev" } as Parameters<typeof pr>[4], "t1");
    expect(await x.get(main)).toMatchObject({ links: ["team/site#9"], lines: expect.arrayContaining([expect.objectContaining({ text: "снова — ночная упала: память" })]) });
  });
  it("у дубля то же условие, но отвечает на него человек: слияние его не теряет — у основного обе строки, и каждая спрошена у своего", async () => {
    const TEXT = "дверь закрывается", x = await moored(), main = await open(x, "Дверь", { ready: [{ text: TEXT, ask: "session" }] }), dup = await open(x, "Дверь хлопает", { in: "9h", ready: [{ text: TEXT, ask: "human" }, { text: TEXT, ask: "session" }] });
    await x.run();
    x.need(await merges(x, dup, main));
    await x.run();
    await hands(x, main);
    await x.run();
    await x.does(`${main}-judge@laptop`, { do: "done", ticket: main });
    await x.run();
    expect(await x.get(main)).toMatchObject({ state: "you", ready: [{ ask: "session", word: "yes" }, { ask: "human" }] });
  });
  it("у дубля была строка замысла, а основное уже делают: её спросят, и «нет» на неё работница слышит", async () => {
    const x = await moored(), main = await open(x, "Почистить базу"), dup = await open(x, "Стереть старое", { in: "9h", ready: [{ text: "замысел принят", ask: "human", plan: true }] });
    await x.run();
    x.need(await merges(x, dup, main));
    await x.run();
    await hands(x, main);
    await x.run();
    expect((await x.get(main)).state).toBe("you");
    x.need(await x.s.ask("yard.do", { project: "site", do: "done", ticket: main, no: true, line: "ноябрь не трогай" }));
    await x.run();
    expect(read(x)).toMatch(/Сейчас: строка «замысел принят» — «нет»: ноябрь не трогай/);
  });
  it("просьбу человека и срочное слили с обычным делом: очередь у него теперь их", async () => {
    const x = await moored({ pace: { size: 0 } }), main = await open(x, "Крыша течёт"), other = await open(x, "Забор", { urgent: true }), mine = x.need<{ id: string }>(await x.s.ask("yard.do", { project: "site", do: "case", title: "Потолок мокрый" })).id, order = async () => (await x.page()).cases.filter((c) => c.state !== "over").sort((a, b) => a.queue! - b.queue!).map((c) => c.id);
    expect(await order()).toEqual([other, mine, main]);
    x.need(await merges(x, mine, main));
    expect(await order()).toEqual([other, main]);
  });
  it("сливают дело с делом: поручение, вопрос и ожидание себе не сливают ни в дело, ни в них — чужое дело прежнее", async () => {
    const G = "guest@laptop", x = await moored({}, [session(G, 7), session("helper@laptop", 6)]), main = await open(x, "Чужое дело", { ready: [HUMAN] }), mine = await x.does(G, { do: "case", title: "Моё дело", in: "9h", ready: [{ text: "правка слита", ask: "pr" }] });
    const errands = [await x.does(G, { do: "task", to: "helper@laptop", title: "Посчитай" }), await x.does(G, { do: "task", to: "human", title: "Стереть?", in: "1h", or: "нет" }), await x.does(G, { do: "task", to: G, title: "Жду", in: "1h", or: "проверю", links: ["team/site#99"] })];
    await x.run();
    await hands(x, main);
    await x.run();
    const was = await x.get(main);
    for (const id of errands) for (const [a, b] of [[id, main], [mine, id]] as const) expect(await merges(x, a, b, G), `${a} → ${b}`).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining(`${id} — поручение`) });
    expect([await x.get(main), (await x.get(mine)).state, (await x.get(errands[0]!)).state]).toEqual([was, "wait", "go"]);
  });
  it.each(["в работе", "сдано, круги вышли"])("слила та, кто основного не ведёт, — оно %s: его ведущая узнаёт, а круги считают заново", async (state) => {
    const G = "guest@laptop", out = state !== "в работе", x = await moored({ tags: [{ name: "fight", lead: {} }], pace: { rounds: 1 } }, [session(G, 7)]), main = await open(x, "Вход сломан", { tag: "fight", ready: [HUMAN] }), no = async () => { await hands(x, main); await x.run(); x.need(await x.s.ask("yard.do", { project: "site", do: "done", ticket: main, no: true, line: "криво" })); await x.run(); };
    await x.run();
    if (out) await no();
    expect((await x.get(main)).state).toBe(out ? "stuck" : "go");
    const dup = await x.does(G, { do: "case", title: "Дверь скрипит", gist: "петля ржавая", machine: "строка журнала", in: "9h" });
    await x.run();
    x.m.read.length = 0;
    x.need(await merges(x, dup, main, G));
    await x.run();
    const lead = read(x, "fight@laptop"), worker = read(x);
    expect([lead.split(`слито ${dup} «Дверь скрипит» — одна причина`).length, worker]).toEqual([2, expect.stringMatching(/петля ржавая[^]*строка журнала/)]);
    expect((await x.get(main)).state).toBe("go");
    // ведущая слила сама — говорить ей не о чем
    const own = await x.does("fight@laptop", { do: "case", tag: "fight", title: "Окно", in: "9h" });
    x.m.read.length = 0;
    x.need(await merges(x, own, main, "fight@laptop"));
    await x.run();
    expect([read(x, "fight@laptop"), read(x)]).toEqual(["", expect.stringContaining(`слито ${own}`)]);
  });
  // чьё: случайная проба 1 янв. 2027
  it("дубль в своё дело влила сама работница: сказанное в нём другими она слышит", async () => {
    const x = await moored(), main = await open(x, "Вход сломан"), dup = await x.does(R, { do: "case", title: "Дверь скрипит", in: "9h", machine: "строка журнала" });
    await x.run();
    await x.does(R, { do: "say", ticket: dup, line: "петлю не трогай" });
    const mine = await x.does(W, { do: "case", title: "Дверь заедает", in: "9h" });
    await x.does(R, { do: "say", ticket: mine, line: "и замок" });
    x.m.read.length = 0;
    x.need(await merges(x, mine, main, W));
    x.need(await merges(x, dup, main));
    await x.run();
    expect(read(x)).toMatch(/и замок[^]*строка журнала[^]*петлю не трогай/);
  });
  it("дубль уже делали: его работнице сказано, куда отдать сделанное", async () => {
    const x = await moored(), [main, dup] = [await open(x, "Вход сломан"), await open(x, "Дверь скрипит")], D = `${dup}@laptop`;
    await x.run();
    x.need(await merges(x, dup, main));
    await x.run();
    expect(read(x, D)).toMatch(new RegExp(`слито с ${main}: одна причина.*что успела — скажи туда`));
    await x.does(D, { do: "say", ticket: main, line: "петлю уже сняла" });
    await x.run();
    expect(x.sent("message")).toEqual([expect.objectContaining({ to: W, text: expect.stringContaining("петлю уже сняла") })]);
  });
  it("велено делать, а ступень — замысел: работнице сказано, что самого дела не начинать", async () => {
    const x = await moored(), id = await open(x, "Стереть старое", { in: "9h", ready: [{ text: "замысел принят", ask: "human", plan: true }] });
    await x.does(R, { do: "task", ticket: id, title: "начни с архива" });
    await x.run();
    expect(read(x)).toMatch(/Сейчас: начни с архива\n\nЭто замысел.*Самого дела не начинай/);
  });
});

// чьё: замер мастерской sbdev за неделю, 1 янв. 2027 — machine несут 251 из 392 строк в тикет и 9 из 29 возвратов; Верфь это поле молча не брала
describe("подробности и лишние поля: что сказано, то услышано", () => {
  const H = "helper@laptop", A = "asker@laptop", LOG = "строка журнала 41", read = (x: Site, who = W) => (x.row(who), x.m.read.filter((r) => r.to === who).map((r) => r.frame.text).join("\n")), people = [session(H, 6), session(A, 7)];
  it.each(["say", "edit", "task"] as const)("machine у %s: слышит та, кто делает, и лежит в деле для следующей", async (how) => {
    const x = await moored(), id = await x.does("root@laptop", { do: "case", title: "Вход сломан", machine: "проба 7" });
    await x.run();
    x.m.read.length = 0;
    await x.does("root@laptop", { do: how, ticket: id, machine: LOG, ...{ say: {}, edit: { gist: "петля ржавая" }, task: { title: "смажь петлю" } }[how] });
    await x.run();
    expect([read(x).includes(LOG), (await x.get(id)).machine]).toEqual([true, `проба 7\n${LOG}`]);
  });
  it("поручение: ссылки и подробности доходят в обе стороны — и с первой задачей, и с возвратом", async () => {
    const x = await moored({}, people), id = await x.does(A, { do: "task", to: H, title: "Прочти запрос", links: ["team/site#7"] });
    await x.run();
    expect(read(x, H)).toContain("team/site#7");
    await x.does(H, { do: "done", ticket: id, line: "вот правка", links: ["team/site#8"] });
    await x.run();
    expect(read(x, A)).toMatch(/вот правка\nСсылки: team\/site#8/);
    await x.does(A, { do: "task", ticket: id, line: "падает", machine: LOG });
    await x.run();
    expect(read(x, H)).toContain(`падает\n${LOG}`);
  });
  it("поле, которого действие не берёт, — отказ с его именем, а не тишина", async () => {
    const x = await moored({}, people), id = await x.does(A, { do: "case", title: "Вход сломан" }), errand = await x.does(A, { do: "task", to: H, title: "Посчитай" }), ready = [{ text: "верно", ask: "session" }];
    for (const [f, name] of [[{ do: "say", ticket: id, line: "к сведению", gist: "петля ржавая" }, "gist"], [{ do: "task", to: H, title: "Почини", ready }, "ready"], [{ do: "edit", ticket: errand, ready }, "ready"], [{ do: "edit", ticket: errand, tag: "project" }, "tag"], [{ do: "task", ticket: errand, line: "ещё", links: ["team/site#7"] }, "links"]] as const)
      expect(await x.act(A, f), JSON.stringify(f)).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining(`не берёт ${name}`) });
    await x.does(A, { do: "say", ticket: id, line: "к сведению", gist: "", ready: [], urgent: false });
  });
  it("вопрос человеку: уточнили отвеченный — он видит уточнение; спросили второй раз, не дождавшись, — видит оба", async () => {
    const x = await moored({}, people), man = (ticket: string, line: string) => x.s.ask("yard.do", { project: "site", do: "done", ticket, line }), asked = async () => (await x.page()).asks.map((q) => q.text), term = { in: "3h", or: "не стираю" };
    const ask = await x.does(A, { do: "task", to: "human", title: "Стереть старое?", ...term });
    await x.run();
    x.need(await man(ask, "что именно?"));
    await x.run();
    expect((await x.act(A, { do: "task", ticket: ask, title: "Журналы за ноябрь" })).why).toContain("вопрос человеку — с in и or");
    await x.does(A, { do: "task", ticket: ask, title: "Журналы за ноябрь", ...term });
    await x.does(A, { do: "task", ticket: ask, title: "и копии?", ...term });
    expect(await asked()).toEqual(["Журналы за ноябрь и копии?"]);
    x.need(await man(ask, "стирай"));
    const id = await x.does("root@laptop", { do: "case", title: "Вход" });
    for (const title of ["Красить?", "И какой краской?"]) await x.does("root@laptop", { do: "task", ticket: id, to: "human", title, ...term });
    expect(await asked()).toEqual(["Красить? И какой краской?"]);
  });
  it("поручение отдали человеку — спрашивают его, а прежней сказано остановиться; ожиданию себе нужен час, чужой задаче его не называют", async () => {
    const x = await moored({}, people), id = await x.does(A, { do: "task", to: H, title: "Реши, красить ли" }), wait = await x.does(A, { do: "task", to: A, title: "Жду краску", in: "1h", or: "спрошу" }), term = { in: "3h", or: "не крашу" };
    await x.run();
    expect([(await x.act(A, { do: "task", ticket: wait, line: "и кисти" })).why, (await x.act(A, { do: "task", ticket: id, line: "скорее", ...term })).why]).toEqual([expect.stringContaining("назови час"), expect.stringContaining("та, у кого она")]);
    await x.does(A, { do: "task", ticket: id, to: "human", title: "Красить ли?", ...term });
    await x.run();
    expect([(await x.get(id)).state, read(x, H)]).toEqual(["you", expect.stringContaining("не доделывай")]);
    await x.does(A, { do: "task", ticket: wait, line: "и кисти", in: "2h", or: "спрошу обоих" });
    await x.run(Date.now() + 2 * HOUR + MIN);
    expect(read(x, A)).toContain("час пришёл: спрошу обоих");
  });
  it("поручение вернули раньше, чем дошёл ответ: давшая получает оба", async () => {
    const x = await moored({}, people), id = await x.does(A, { do: "task", to: H, title: "Посчитай прогоны" });
    await x.run();
    await x.does(H, { do: "done", ticket: id, line: "прогонов 42" });
    await x.does(A, { do: "task", ticket: id, line: "и дубли" });
    await x.run();
    await x.does(H, { do: "done", ticket: id, line: "дублей 7" });
    await x.run();
    expect([read(x, A).includes("прогонов 42"), read(x, A).includes("дублей 7")]).toEqual([true, true]);
  });
});

// чьё: стопы совета 1 янв. 2027 — ответ держался за слова строки: прежняя приёмщица отвечала за человека, а делавшая принимала своё
describe("кто и на что ответил", () => {
  const J = "site-y1-judge@laptop", TEXT = "выпуск принят", heard = (x: Site, who: string) => (x.row(who), x.m.read.filter((r) => r.to === who).map((r) => r.frame.text).join("\n"));
  /** Дело сдано, и строку TEXT принимает ответчик ask. */
  async function judged(ask: string, def: object = {}, ready: object[] | undefined = [{ text: TEXT, ask }]) {
    const x = await moored({ checks: { lint: { title: "Чисто", at: "@laptop", run: "lint", for: "30s" } }, ...def }), id = await x.does("root@laptop", { do: "case", title: "Выпуск", ...(ready ? { ready } : {}) });
    await x.run();
    return { x, id, hand: async () => { await x.does(W, { do: "done", ticket: id, line: "собрала", links: [] }); await x.run(); } };
  }
  it.each(["правкой дела", "определением"])("слова строки те же, а отвечает теперь человек — %s: прежней сказано остановиться, её запоздавший ответ отклонён, спрашивают человека", async (how) => {
    const own = how === "правкой дела", { x, id, hand } = await judged("session", own ? {} : { ready: [{ text: TEXT, ask: "session" }] }, own ? undefined : []), row = { text: TEXT, ask: "human" };
    await hand();
    expect((await x.get(id)).who).toBe(J);
    if (own) await x.does("root@laptop", { do: "edit", ticket: id, ready: [row] });
    else { x.repo.files[FILE] = JSON.stringify({ project: "site", ready: [row] }); x.need(await x.apply()); }
    expect(await x.act(J, { do: "done", ticket: id, line: "всё хорошо" })).toMatchObject({ ok: false, error: expect.stringMatching(/changed|not_yours/) });
    await x.run();
    expect([(await x.get(id)).state, (await x.get(id)).ready, heard(x, J)]).toEqual(["you", [expect.objectContaining(row)], expect.stringContaining("принимать её больше не нужно")]);
    expect((await x.get(id)).ready[0]).not.toHaveProperty("word");
    x.need(await x.s.ask("yard.do", { project: "site", do: "done", ticket: id, line: "принято" }));
    await x.run();
    expect((await x.get(id)).end).toBe("done");
  });
  it("проверка ещё отвечает, а строку тем временем отдали человеку: её «да» не о нём", async () => {
    const { x, id, hand } = await judged("check:lint");
    x.late.set("shell.run", async () => { x.late.clear(); await x.does("root@laptop", { do: "edit", ticket: id, ready: [{ text: TEXT, ask: "human" }] }); });
    await hand();
    await x.run();
    expect((await x.get(id)).state).toBe("you");
  });
  it("кто принимает, тот не делает: работу приёмщице этого дела не дать", async () => {
    const { x, id, hand } = await judged("session");
    await hand();
    expect(await x.act("root@laptop", { do: "task", ticket: id, to: J, title: "доделай сама" })).toMatchObject({ ok: false, error: "not_given", why: expect.stringContaining("кто принимает, тот не делает") });
    expect((await x.get(id)).who).toBe(J);
  });
  it("приёмщица ещё открывается, а ведущая велела делать дальше: никого не назвала — делает прежняя работница", async () => {
    const { x, id } = await judged("session");
    x.broken.set("role.wake", "Host обновляется");
    await x.does(W, { do: "done", ticket: id, line: "собрала", links: [] });
    await x.run();
    x.broken.clear();
    await x.does("root@laptop", { do: "task", ticket: id, title: "и подпиши" });
    await x.run();
    expect([(await x.get(id)).who, heard(x, W)]).toEqual([W, expect.stringContaining("Сейчас: и подпиши")]);
  });
});

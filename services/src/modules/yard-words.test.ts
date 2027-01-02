// Верфь, слова и добавленная работа: сказанное о деле доходит до той, кто его делает, а работа, прибавленная сданному или сделанному, не пропадает.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cut, HOUR, MIN, moored, number, session, type Site, YURI } from "../../test/yard.ts";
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
    x.need(await x.answers(ask, "не стирай"));
    await x.run();
    for (const said of ["выложено, смотри", "переписала: суть", "на нём держится отчёт", "не стирай"]) expect(read(x, H).split(said), said).toHaveLength(2);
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
    expect([read(x), read(x, "site-y1-judge@laptop")]).toEqual([expect.stringContaining("переписала: суть"), expect.stringContaining("переписала: суть")]);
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
      expect((await x.get(id)).ready.map((l) => l.ask)).toEqual([N.ask]);
      await x.does("root@laptop", { do: "edit", ticket: id, ready: [N, LOOP] });
    } else await x.does("root@laptop", { ticket: id, ...(how === "edit" ? { do: "edit", ready: [N, LOOP] } : { do: "task", title: "петля скрипит" }) });
    await x.run();
    if (how !== "edit") {
      expect(read(x, W)).toMatch(how === "drop" ? /петля скрипит[^]*петля смазана[^]*дверь не трогай[^]*нужен тест/ : /петля скрипит/);
      await x.does(W, { do: "done", ticket: id, line: "смазала", links: [] });
    }
    await later(1);
    if (how !== "task") {
      expect((await x.get(id)).state).toBe("you");
      x.need(await x.answers(id, "да"));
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
    const hands = (n: string) => x.does(`${n}@laptop`, { do: "done", ticket: n, line: "готово", links: [] });
    await hands(id);
    for (let i = 0; i < 3 && !x.row(`${waits}@laptop`); i++) await x.run(Date.now() + HOUR);
    await hands(waits);
    await x.run();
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
    x.broken.set("notice", "sdk_error: ввод не принят");
    await x.does("root@laptop", { do: "task", ticket: id, title: "петлю не трогай" });
    await x.run();
    x.broken.clear();
    expect((await x.get(id)).state).toBe("stuck");
    x.m.read.length = 0;
    await x.does("root@laptop", { do: "edit", ticket: id, urgent: true });
    await x.run();
    expect(read(x, H)).toContain("Сейчас: root@laptop: петлю не трогай");
  });
  it("дубль сливают, а основное дело в тот же миг сменили или кончили: слияние не прошло, и ничего не стёрто", async () => {
    const x = await moored(), id = await x.does("root@laptop", { do: "case", title: "Вход" }), dup = await x.does("root@laptop", { do: "case", title: "Дверь", in: "5h", ready: [LOOP] }), merge = { do: "drop", ticket: dup, into: id, line: "одно" };
    await x.run();
    cut.before = () => x.does(W, { do: "say", ticket: id, line: "начала", links: ["team/site#7"] });
    expect((await x.act("root@laptop", merge)).error).toBe("changed");
    cut.before = async () => x.need(await x.answers(id, "принято", { all: true }));
    expect((await x.act("root@laptop", merge)).error).toBe("changed");
    expect([(await x.get(id)).links, (await x.get(id)).end, (await x.get(dup)).state]).toEqual([["team/site#7"], "done", "wait"]);
  });
});

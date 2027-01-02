// Верфь: сказано дважды, дело слито с другим, у строки сменился ответчик — слова, условия и работа не теряются. Источники — у групп: круги совета и замеры.
import { afterEach, describe, expect, it, vi } from "vitest";
import { FILE, HOUR, MIN, moored, number, session, type Site } from "../../test/yard.ts";
import { placeOf } from "./yard/base.ts";
import { landed, pr } from "./yard/events.ts";

const W = "site-y1@laptop";
afterEach(() => vi.useRealTimers());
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
    x.need(await x.answers(id, "дверь скрипит", { no: true }));
    await later(x, 1);
    x.broken.clear();
    await x.does(R, { do: "task", ticket: id, title: "почини крышу" });
    await later(x, 20);
    expect(read(x).match(/Сейчас: .*/g)).toEqual(["Сейчас: строка «человек принял» — «нет»: дверь скрипит. Исправь и сдай снова. Следом сказано: почини крышу"]);
  });
  it("дело ждёт другого, а то слили, и не раз: слово — за последним основным, и правка, названная дублю потом, этого не сбивает", async () => {
    const x = await moored(), [dup, mid, main] = [await open(x, "Дубль", { in: "9h" }), await open(x, "И он дубль", { in: "9h" }), await open(x, "Основное")], waits = await open(x, "Ждёт дубля", { ready: [{ text: "дубль кончен", ask: dup }] });
    await x.run();
    for (const [a, b] of [[dup, mid], [mid, main]] as const) x.need(await merges(x, a, b));
    await pr(x.s.env, x.outside, x.s.fleet, "site", { pr: "team/site#9", outcome: "merged", body: `Закрывает: ${dup}`, by: "rev" } as Parameters<typeof pr>[4], "t1");
    await later(x, 31);
    expect([(await x.get(dup)).step, (await x.get(waits)).ready]).toEqual([`дубль ${mid}`, [expect.objectContaining({ word: "early", note: "ещё не кончено" })]]);
    for (const id of [main, waits]) { await hands(x, id); await later(x, 1); }
    expect([(await x.get(main)).end, (await x.get(waits)).end]).toEqual(["done", "done"]);
  });
  it.each([["которое ждёт дубля", true], ["которого ждал дубль", false]] as const)("дубль слит с делом, %s: само себя дело не ждёт — ни строкой, ни советом её взять, а прочее цело", async (_, awaits) => {
    const x = await moored(), one = await open(x, "Крыльцо"), two = await open(x, "Дверь", { in: "9h", ready: [{ text: "крыльцо готово", ask: one }, HUMAN] }), [dup, into] = awaits ? [one, two] : [two, one];
    await x.run();
    const notes = JSON.stringify(x.need<{ notes?: unknown }>(await merges(x, dup, into)).notes ?? "");
    expect([(await x.get(into)).ready.map((l) => l.text), notes.includes("человек принял"), notes.includes("крыльцо готово")]).toEqual([awaits ? ["человек принял"] : [], !awaits, false]);
    await x.does(R, { do: "task", ticket: into, title: "доделай" });
    await x.run();
    await hands(x, into);
    await x.run();
    if (awaits) x.need(await x.answers(into, "да"));
    await x.run();
    expect((await x.get(into)).end).toBe("done");
  });
  it("кольцо через слитое: дело, которого ждёт основное, само ждёт дубля — слияние отказано, и всё цело", async () => {
    const x = await moored(), [dup, mid] = [await open(x, "Дубль", { in: "9h" }), await open(x, "Ждёт дубля", { in: "9h" })], into = await open(x, "Ждёт среднего", { in: "9h", ready: [{ text: "среднее готово", ask: mid }] });
    await x.does(R, { do: "edit", ticket: mid, ready: [{ text: "дубль готов", ask: dup }] });
    expect(await merges(x, dup, into)).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining(`${into} → ${mid} → ${into}`) });
    expect((await x.get(dup)).state).toBe("wait");
  });
  // чьё: pmx6r0757-y92 — «готово» у дубля не берут, а красное число завело бы такое же дело следом за слиянием
  it("дело о красном числе влито в другое: «готово» основного прежнее, а нового дела о числе нет, пока основное открыто", async () => {
    const x = await moored({ numbers: { a: number({ tag: "project", check: { at: "@laptop", run: "a", for: "30s" } }) } });
    x.says.set("a", () => "4");
    await later(x, HOUR / MIN + 1);
    const red = (await x.page()).cases[0]!.id, main = await open(x, "Крыльцо", { ready: [HUMAN] });
    expect(JSON.stringify(x.need<{ notes?: unknown }>(await merges(x, red, main)).notes)).toContain("number:a");
    await later(x, 5);
    expect([(await x.get(main)).ready.map((l) => l.text), (await x.page()).cases.filter((c) => !c.end).map((c) => c.id)]).toEqual([["человек принял"], [main]]);
    x.need(await x.answers(main, "готово", { all: true }));
    await later(x, 5);
    expect((await x.page()).cases.filter((c) => !c.end)).toHaveLength(1);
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
  it("у дубля то же условие, но отвечает на него человек: ответ называет его строку, а взяли её — обе у основного, и каждая спрошена у своего", async () => {
    const TEXT = "дверь закрывается", x = await moored(), main = await open(x, "Дверь", { ready: [{ text: TEXT, ask: "session" }] }), dup = await open(x, "Дверь хлопает", { in: "9h", ready: [{ text: TEXT, ask: "human" }, { text: TEXT, ask: "session" }] });
    await x.run();
    expect(x.need<{ notes?: { text: string }[] }>(await merges(x, dup, main)).notes!.map((n) => n.text)).toEqual([expect.stringContaining(JSON.stringify([{ text: TEXT, ask: "human" }]))]);
    await x.does(R, { do: "edit", ticket: main, ready: [{ text: TEXT, ask: "session" }, { text: TEXT, ask: "human" }] });
    await x.run();
    await hands(x, main);
    await x.run();
    await x.does(`${main}-judge@laptop`, { do: "done", ticket: main });
    await x.run();
    expect(await x.get(main)).toMatchObject({ state: "you", ready: [{ ask: "session", word: "yes" }, { ask: "human" }] });
  });
  it("у дубля была строка замысла, и её взяли, а основное уже делают: её спросят, и «нет» на неё работница слышит", async () => {
    const x = await moored(), main = await open(x, "Почистить базу"), dup = await open(x, "Стереть старое", { in: "9h", ready: [{ text: "замысел принят", ask: "human", plan: true }] });
    await x.run();
    x.need(await merges(x, dup, main));
    await x.does(R, { do: "edit", ticket: main, ready: [{ text: "замысел принят", ask: "human", plan: true }] });
    await x.run();
    await hands(x, main);
    await x.run();
    expect((await x.get(main)).state).toBe("you");
    x.need(await x.answers(main, "ноябрь не трогай", { no: true }));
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
    const G = "guest@laptop", out = state !== "в работе", x = await moored({ tags: [{ name: "fight", lead: {} }], pace: { rounds: 1 } }, [session(G, 7)]), main = await open(x, "Вход сломан", { tag: "fight", ready: [HUMAN] }), no = async () => { await hands(x, main); await x.run(); x.need(await x.answers(main, "криво", { no: true })); await x.run(); };
    await x.run();
    if (out) await no();
    expect((await x.get(main)).state).toBe(out ? "stuck" : "go");
    const dup = await x.does(G, { do: "case", title: "Дверь скрипит", gist: "петля ржавая", machine: "строка журнала", in: "9h" });
    await x.run();
    x.m.read.length = 0;
    x.need(await merges(x, dup, main, G));
    await x.run();
    const worker = read(x);
    await x.run(Date.now() + 31 * MIN);
    const lead = read(x, "fight@laptop");
    expect([lead.split(`слито ${dup} «Дверь скрипит» — одна причина`).length, worker]).toEqual([2, expect.stringMatching(/петля ржавая[^]*строка журнала/)]);
    expect((await x.get(main)).state).toBe("go");
    // ведущая слила сама — говорить ей не о чем
    const own = await x.does("fight@laptop", { do: "case", tag: "fight", title: "Окно", in: "9h" });
    x.m.read.length = 0;
    x.need(await merges(x, own, main, "fight@laptop"));
    await x.run();
    expect([read(x, "fight@laptop"), read(x)]).toEqual(["", expect.stringContaining(`слито ${own}`)]);
  });
  // чьё: проба трёх моделей на дев-флоте, 1 янв. 2027 — дубль влили в сданное, а оно ждало ответа человека: влитого не делал никто, пока он не ответит или не промолчит сутки
  const NUMBER = { text: "число в цели", ask: "number:loops" };
  it.each([
    ["человека спросили, принимает ли он", HUMAN, "you"], ["человека спросили о своём", NUMBER, "you"], ["принимает чужая сессия", { text: "0 блокеров", ask: "session" }, "go"],
    ["судят замысел", { ...HUMAN, plan: true }, "you"], ["под присмотром", NUMBER, "watch"], ["ждёт руки после «нет»", HUMAN, "next"],
  ])("дубль влит в сданное, %s: работница получает влитое сразу, прежнего вопроса и приёмки больше нет, сказанное человеком цело", async (state, row, was) => {
    const G = "guest@laptop", own = state.endsWith("о своём"), x = await moored({ numbers: { loops: { title: "Петли", goal: "= 0", every: "1h", check: { at: "@laptop", run: "loops", for: "30s" } } } }, [session(G, 7)]);
    x.says.set("loops", () => "0");
    const main = await open(x, "Сложить номера", { ready: [row] }), dup = await x.does(G, { do: "case", title: "Назвать минимум", in: "5h", gist: "и минимум назови" });
    await x.run();
    await hands(x, main);
    await later(x, was === "watch" ? 61 : 1);
    if (own) await x.does(R, { do: "task", ticket: main, to: "human", title: "Какой номер первым?", in: "5h", or: "17" });
    if (was === "next") x.need(await x.answers(main, "криво", { no: true })); else await x.run();
    expect((await x.get(main)).state).toBe(was);
    if (was === "you") { x.need(await x.s.ask("yard.do", { project: "site", do: "say", ticket: main, line: "ещё смотрю" })); await x.run(); }
    x.m.read.length = 0;
    const notes = x.need<{ notes?: { text: string }[] }>(await merges(x, dup, main, own ? R : G)).notes;
    await x.run();
    const got = await x.get(main), given = x.m.read.filter((r) => r.to === W).map((r) => r.frame.text).join("\n");
    expect([got.state, got.stage, given.match(/Сейчас: .*/g)]).toEqual(["go", state.includes("замысел") ? "plan" : "work", [`Сейчас: в дело влито ${dup} «Назвать минимум»: сделай и это${was === "next" ? ". строка «человек принял» — «нет»: криво" : ""}`]]);
    expect([(await x.page()).asks, given]).toEqual([[], expect.stringMatching(/и минимум назови\nначать просили не раньше /)]);
    if (was === "go") expect(read(x, "site-y1-judge@laptop")).toMatch(/в дело влито .*Приёмку не доделывай/);
    // вопрос сняла сама спросившая — слиянием: ей говорит ответ
    if (own) expect(notes).toEqual([expect.objectContaining({ text: expect.stringContaining("твой вопрос человеку «Какой номер первым?»") })]);
    if (was !== "you" || own) return;
    await hands(x, main);
    await x.run();
    expect((await x.get(main)).tasks.at(-1)).toMatchObject({ kind: "ask", line: "ещё смотрю" });
  });
  // чьё: своя вычитка 1 янв. 2027
  it("приёмщица влила в принимаемое своё находку: ответ говорит, что её приёмку сняли; отложенное ведущей слияние не начинает раньше часа", async () => {
    const x = await moored(), main = await open(x, "Крыльцо", { ready: [{ text: "0 блокеров", ask: "session" }] }), J = `${main}-judge@laptop`;
    await x.run();
    await hands(x, main);
    await x.run();
    const mine = await x.does(J, { do: "case", title: "Ступень шатается", in: "9h" });
    expect(x.need<{ notes?: { text: string }[] }>(await merges(x, mine, main, J)).notes).toEqual([expect.objectContaining({ text: expect.stringContaining("твою приёмку сняли") })]);
    await x.run();
    expect((await x.get(main)).who).toBe(W);
    await hands(x, main);
    await x.does(R, { do: "edit", ticket: main, in: "3h" });
    await x.run();
    x.need(await merges(x, await open(x, "Перила", { in: "9h" }), main));
    await x.run();
    expect((await x.get(main)).state).toBe("wait");
    await later(x, 181);
    expect([(await x.get(main)).state, read(x).match(/Сейчас: .*/g)!.at(-1)]).toEqual(["go", expect.stringContaining("«Перила»: сделай и это")]);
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
  it("вопрос человеку: уточнили отвеченный — он видит уточнение; спросили второй раз, не дождавшись, — видит только новый, а прежний остаётся в хронологии", async () => {
    const x = await moored({}, people), man = x.answers, asked = async () => (await x.page()).asks.map((q) => q.text), term = { in: "3h", or: "не стираю" };
    const ask = await x.does(A, { do: "task", to: "human", title: "Стереть старое?", ...term });
    await x.run();
    x.need(await man(ask, "что именно?"));
    await x.run();
    expect((await x.act(A, { do: "task", ticket: ask, title: "Журналы за ноябрь" })).why).toContain("вопрос человеку — с in и or");
    await x.does(A, { do: "task", ticket: ask, title: "Журналы за ноябрь", ...term });
    // о чём был вопрос, на который он переспросил, — рядом, на той же карточке
    expect((await x.page()).asks.map((q) => [q.title, q.text])).toEqual([["Стереть старое?", "Журналы за ноябрь"]]);
    await x.does(A, { do: "task", ticket: ask, title: "и копии?", ...term });
    expect(await asked()).toEqual(["и копии?"]);
    x.need(await man(ask, "стирай"));
    const id = await x.does("root@laptop", { do: "case", title: "Вход" });
    for (const title of ["Красить?", "И какой краской?"]) await x.does("root@laptop", { do: "task", ticket: id, to: "human", title, ...term });
    expect(await asked()).toEqual(["И какой краской?"]);
    expect((await x.get(id)).lines.map((l) => l.text)).toEqual(expect.arrayContaining(["Красить?", "И какой краской?"]));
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
    x.need(await x.answers(id, "принято"));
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
  // чьё: случайная проба 1 янв. 2027 — «нет» ещё не отвезли, а с дублем пришла другая правка: строка стала о новом наборе, и слов приёмки работница не слышала
  it("приёмка сказала «нет», и в тот же миг влили дубль с другой правкой — работница слышит и его", async () => {
    const x = await moored({ ready: [{ text: "0 блокеров", ask: "session", code: true }] }), [id, dup] = [await x.does("root@laptop", { do: "case", title: "Крыльцо" }), await x.does("root@laptop", { do: "case", title: "Ступени" })], W1 = `${id}@laptop`;
    await x.run();
    await x.does(`${dup}@laptop`, { do: "say", ticket: dup, line: "запрос открыт", links: ["team/site#8"] });
    await x.does(W1, { do: "done", ticket: id, line: "готово", links: ["team/site#7"] });
    await x.run();
    await x.does(`${id}-judge@laptop`, { do: "done", ticket: id, line: "перила шатаются", no: true });
    await x.does("root@laptop", { do: "drop", ticket: dup, into: id, line: "одна беда" });
    await x.run();
    expect(x.m.read.filter((r) => r.to === W1 && String((r.frame as { text?: string }).text).includes("перила шатаются"))).toHaveLength(1);
  });
  // чьё: случайная проба 1 янв. 2027 — приёмщицу открыли, а номер её записать не успели: в тот же миг в дело влили дубль
  it("номер приёмщицы в записи не лёг — её выдаёт место: работу ей всё равно не дать", async () => {
    const x = await moored({ ready: [{ text: "0 блокеров", ask: "session" }] }), [id, dup] = [await x.does("root@laptop", { do: "case", title: "Крыльцо" }), await x.does("root@laptop", { do: "case", title: "Ступени" })];
    await x.run();
    x.late.set("role.wake", async (f) => { if ((f as { name?: string }).name !== `${id}-judge`) return; x.late.clear(); await x.does("root@laptop", { do: "drop", ticket: dup, into: id, line: "одна беда" }); });
    await x.does(`${id}@laptop`, { do: "done", ticket: id, line: "готово", links: [] });
    await x.run();
    expect([(await x.get(id)).tasks.find((t) => t.kind === "judge"), x.row(`${id}-judge@laptop`)?.by]).toMatchObject([{ end: "lost" }, ".yard"]);
    expect((await x.get(id)).tasks.find((t) => t.kind === "judge")!.who).toBeUndefined();
    expect(await x.act("root@laptop", { do: "task", ticket: id, to: `${id}-judge@laptop`, title: "доделай сама" })).toMatchObject({ ok: false, error: "not_given", why: expect.stringContaining("кто принимает, тот не делает") });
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
  it.each(["когда приёмщица уже приняла", "пока она смотрит"])("назвали ещё одну правку, %s: без приёмки её не сольют", async (when) => {
    const CODE = { text: "0 блокеров", ask: "session", code: true }, { x, id } = await judged("session", { ready: [CODE, { text: "правка слита", ask: "pr", code: true }] }, []), yes = () => x.act(J, { do: "done", ticket: id, line: "чисто" }, true), merged = () => ({ state: "closed", merged: true, merged_at: new Date().toISOString() });
    await x.does(W, { do: "done", ticket: id, line: "собрала", links: ["team/site#7"] });
    await x.run();
    if (when === "когда приёмщица уже приняла") { expect((await yes()).ok).toBe(true); await x.run(); }
    await x.does(W, { do: "say", ticket: id, links: ["team/site#8"] });
    for (const n of [7, 8]) x.prs.set(n, merged);
    if (when === "пока она смотрит") expect((await yes()).error).toBe("changed");
    await x.run();
    expect([(await x.get(id)).who, heard(x, J)]).toEqual([J, expect.stringContaining("team/site#8")]);
    expect((await yes()).ok).toBe(true);
    for (const ms of [5, 31 * MIN, 5]) await x.run(Date.now() + ms);
    expect((await x.get(id)).end).toBe("done");
  });
  it("слитый запрос сам назвал дело: его правку тоже принимают, хотя бы прежнюю уже приняли", async () => {
    const { x, id } = await judged("session", { ready: [{ text: "0 блокеров", ask: "session", code: true }] }, []);
    await x.does(W, { do: "done", ticket: id, line: "собрала", links: ["team/site#7"] });
    await x.run();
    x.m.read.length = 0;
    await pr(x.s.env, x.outside, x.s.fleet, "site", { pr: "team/site#9", outcome: "merged", body: `Закрывает: ${id}`, by: "rev" } as Parameters<typeof pr>[4], "t1");
    expect((await x.act(J, { do: "done", ticket: id, line: "чисто" }, true)).error).toBe("changed");
    await x.run();
    expect(heard(x, J)).toMatch(/Прими работу[^]*Правка: team\/site#7, team\/site#9/);
    await x.does(J, { do: "done", ticket: id, line: "чисто" });
    await x.run();
    expect((await x.get(id)).end).toBe("done");
  });
  it("правка названа не по форме или такого запроса нет — отказ: дело не кончается без приёмки и не ждёт того, чего нет", async () => {
    const { x, id } = await judged("session", { ready: [{ text: "0 блокеров", ask: "session", code: true }] }, []), net = x.s.state.net, hands = (link: string) => x.act(W, { do: "done", ticket: id, line: "собрала", links: [link] });
    x.s.state.net = (url, init) => (new URL(url).pathname.endsWith("/pulls/404") ? new Response("{}", { status: 404 }) : new URL(url).pathname.endsWith("/pulls/500") ? new Response("{}", { status: 500 }) : net(url, init));
    for (const link of ["#7", "team/site/pull/7", "https://github.com/team/site/tree/fix"]) expect(await hands(link), link).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("не правка") });
    expect(await hands("team/site#404")).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("нет PR #404") });
    for (const f of [{ do: "say", ticket: id }, { do: "case", title: "Ещё" }]) expect((await x.act(W, { ...f, links: ["#7"] })).error, f.do).toBe("bad_input");
    // GitHub молчит — правка принята: спросит её строка
    expect((await hands("team/site#500")).ok).toBe(true);
    await x.run();
    expect((await x.get(id)).who).toBe(J);
  });
});

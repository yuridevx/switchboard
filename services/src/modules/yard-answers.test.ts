// Ответ — о том, что спросили: человек отвечает на вопрос, который видел; его слово — не молчание; «да» и готовность — о нынешних условиях.
// чьё: предварительное чтение совета 1 янв. 2027, роды 1, 2 и 3 — три модели независимо; пробы — prod163.
import { afterEach, describe, expect, it, vi } from "vitest";
import { hook } from "../../test/coders.ts";
import { placeOf } from "./yard/base.ts";
import { pass } from "./yard/pass.ts";
import { pr } from "./yard/events.ts";
import { cut, DAY, FILE, HOUR, MIN, moored, number, session, type Site, YURI } from "../../test/yard.ts";

afterEach(() => void vi.useRealTimers());
const R = "root@laptop", W = "site-y1@laptop", J = "site-y1-judge@laptop", DB = "db@laptop", H = "helper@laptop";
const PAGE = { text: "вид принят", ask: "human" }, PLAN = { text: "можно стирать", ask: "human", plan: true }, CLEAN = { text: "0 блокеров", ask: "session" };
/** что прочла сессия */
const read = (x: Site, who: string) => x.m.read.filter((r) => r.to === who).map((r) => (r.frame as { text?: string }).text).join("\n");
const later = (x: Site, ms: number) => x.run(Date.now() + ms);
const apply = async (x: Site, def: object) => { x.repo.files[FILE] = JSON.stringify({ project: "site", ...def }); x.repo.sha += "+"; x.need(await x.apply()); await x.run(); };
/** человек сказал это в разговоре с корневой */
const wrote = (x: Site, text: string) => {
  const rest = x.s.state.net;
  x.s.state.net = (url, init) => { const u = new URL(url), p = u.searchParams; return u.host === "ch.test:8443" && (p.get("query") ?? "").includes("talk IN (SELECT talk") ? Response.json({ data: p.get("param_session") === R ? [{ data: JSON.stringify({ kind: "in", id: "m1", from: "pult~yuri@example.com", text }) }] : [] }) : rest(url, init); };
  return { text };
};
const question = async (x: Site, id: string) => (await x.get(id)).tasks.findLast((t) => t.kind === "ask")!.question!;
const sends = async (x: Site, id: string) => { await x.does(W, { do: "done", ticket: id, line: "готово", links: [] }); await x.run(); };

describe("ответ человека — на вопрос, который он видел", () => {
  const ASK = { do: "task", to: "human", title: "Стирать старое?", in: "1h", or: "сотру" };
  const asked = async (o: object = {}) => { const x = await moored({}, [session(H, 6)]), id = await x.does(R, { do: "case", title: "Чистка базы", ...o }); await x.run(); return { x, id }; };
  it.each([
    ["срок прошёл, решено умолчанием", async (x: Site, id: string) => { await x.does(R, { ticket: id, ...ASK }); await x.run(); return [await question(x, id), () => later(x, 61 * MIN)]; }, "возражений нет: сотру"],
    ["ведущая дала работу, не дождавшись", async (x: Site, id: string) => { await x.does(R, { ticket: id, ...ASK }); await x.run(); return [await question(x, id), () => x.does(R, { do: "task", ticket: id, title: "сотри, кроме отчётов" })]; }, "дали другую"],
    ["спросили о другом", async (x: Site, id: string) => { await x.does(R, { ticket: id, ...ASK }); const q = await question(x, id); return [q, async () => { await x.answers(id, "нет"); await x.does(R, { ticket: id, ...ASK, title: "А копии?" }); }]; }, "решён"],
    ["другой человек уже ответил", async (x: Site, id: string) => { await x.does(R, { do: "edit", ticket: id, ready: [PAGE, CLEAN] }); await x.run(); await sends(x, id); const q = await question(x, id); return [q, async () => x.need(await x.answers(id, "да"))]; }, "решён"],
    ["строку переписали", async (x: Site, id: string) => { await x.does(R, { do: "edit", ticket: id, ready: [PAGE] }); await x.run(); await sends(x, id); return [await question(x, id), () => x.does(R, { do: "edit", ticket: id, ready: [{ ...PAGE, text: "вид принят на телефоне" }] })]; }, "строку сменили"],
  ] as [string, (x: Site, id: string) => Promise<[number, () => Promise<unknown>]>, string][])("%s: и «да», и «нет», и слово, что принесла сессия, — отказ с тем, чем тот кончился; дело идёт, как шло", async (_what, ask, how) => {
    const { x, id } = await asked(), [q, meanwhile] = await ask(x, id);
    await meanwhile();
    await x.run();
    const was = await x.get(id), word = wrote(x, "нет, не стирай");
    for (const o of [{ line: "да" }, { line: "там отчёты", no: true }]) {
      expect(await x.s.ask("yard.do", { project: "site", do: "done", ticket: id, question: q, ...o })).toMatchObject({ ok: false, error: "changed", why: expect.stringContaining(how) });
      expect(await x.act(R, { do: "done", ticket: id, question: q, word, ...o })).toMatchObject({ ok: false, error: "changed" });
    }
    await x.run();
    expect(await x.get(id)).toMatchObject({ state: was.state, ready: was.ready, tasks: was.tasks });
  });
  it("вопроса нет вовсе — «нет» дела не кончает; номер не назван — отказ называет его; со словом человека свою задачу не сдать", async () => {
    const { x, id } = await asked(), word = wrote(x, "пока не трогайте");
    for (const who of [W, R]) expect(await x.act(who, { do: "done", ticket: id, line: "пока не трогать", no: true, word: who === R ? word : { ...word, session: R } })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("ни о чём не спрашивают") });
    expect(await x.answers(id, "не подходит", { no: true })).toMatchObject({ ok: false, why: "этого вопроса уже нет" });
    expect((await x.get(id)).state).toBe("go");
    await x.does(R, { ticket: id, ...ASK });
    const q = await question(x, id);
    expect(await x.answers(id, "нет", { question: undefined })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("сейчас спрашивают «Стирать старое?»") });
    expect(await x.act(R, { do: "done", ticket: id, line: "не стирать", word })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining(`question: ${q}`) });
    await x.does(R, { do: "done", ticket: id, line: "не стирать: там отчёты", no: true, question: q, word });
    await x.run();
    // прерванное ради вопроса продолжает та же работница — уже с ответом
    expect([(await x.get(id)).state, read(x, W).split("человек ответил — не выходит: не стирать: там отчёты").length]).toEqual(["go", 2]);
  });
  it("человек ответил в разговоре той, что спросила: она донесла ответ до своего вопроса, и обратно он ей не приходит", async () => {
    const x = await moored(), id = await x.does(R, { do: "task", to: "human", title: "Какой заказ первым?", options: ["17", "18"], in: "5h", or: "17" });
    await x.run();
    x.m.read.length = 0;
    await x.does(R, { do: "done", ticket: id, line: "первым 18", question: await question(x, id), word: wrote(x, "первым отгружай 18") });
    await later(x, 6 * HOUR);
    expect([(await x.get(id)).end, (await x.get(id)).tasks.at(-1), read(x, R)]).toEqual(["done", expect.objectContaining({ who: YURI, line: "первым 18" }), ""]);
  });
  it("дело целиком принимает человек, и явно: сам или словом, что принесла сессия; строк больше не спросят", async () => {
    const { x, id } = await asked({ ready: [CLEAN] }), two = await x.does(R, { do: "case", title: "Второе", ready: [CLEAN] });
    expect(await x.act(R, { do: "done", ticket: id, all: true })).toMatchObject({ ok: false, error: "not_yours" });
    expect(await x.answers(id, "нет", { all: true, no: true })).toMatchObject({ ok: false, error: "bad_input" });
    x.need(await x.answers(id, "вижу, хорошо", { all: true }));
    await x.does(R, { do: "done", ticket: two, all: true, line: "хватит и этого", word: wrote(x, "хватит") });
    await x.run();
    expect([await x.get(id), await x.get(two)].map((c) => [c.end, c.lines.at(-1)!.by])).toEqual([["done", YURI], ["done", YURI]]);
    expect(read(x, W)).toContain("человек закрыл — вижу, хорошо");
  });
  it("спросили посреди приёмки: ответил — приёмку спрашивают снова сами; промолчал без умолчания — решает ведущая", async () => {
    const { x, id } = await asked({ ready: [CLEAN] });
    await sends(x, id);
    await x.does(R, { ticket: id, ...ASK });
    await x.run();
    x.need(await x.answers(id, "да"));
    await x.run();
    expect(await x.get(id)).toMatchObject({ state: "go", stage: "judge", who: J });
    await x.does(R, { do: "task", ticket: id, to: "human", title: "Показать?", line: "просил показать", word: wrote(x, "покажи") });
    await x.run();
    await later(x, DAY + MIN);
    expect([(await x.get(id)).state, read(x, R)]).toEqual(["stuck", expect.stringContaining("человек не ответил — решай сама")]);
  });
  it("решено умолчанием — его знает и та, кто дело делает: оно в хронологии", async () => {
    const { x, id } = await asked();
    await x.does(R, { ticket: id, ...ASK });
    await later(x, 61 * MIN);
    expect([read(x, W), (await x.get(id)).lines.map((l) => l.text).join()]).toEqual([expect.stringContaining("он не возразил — сотру"), expect.stringContaining("«Стирать старое?»: возражений нет: сотру")]);
  });
  it.each(["вопрос без дела", "вопрос дела", "приёмка"])("%s переписали, пока карточка на экране: номер новый, прежнее «да» не принято, срок и варианты те же", async (kind) => {
    const { x, id: made } = await asked(kind === "приёмка" ? { ready: [PAGE] } : {});
    if (kind === "приёмка") await sends(x, made);
    const id = kind === "вопрос без дела" ? await x.does(R, { ...ASK, gist: "На тест?", options: ["Да", "Нет"] }) : made;
    if (kind === "вопрос дела") await x.does(R, { ticket: id, ...ASK, options: ["Да", "Нет"] });
    await x.run();
    const was = (await x.page()).asks.find((q) => q.id === id)!;
    await x.does(R, { do: "edit", ticket: id, gist: "На рабочий флот?", title: "Выпуск наружу" });
    await x.run();
    const now = (await x.page()).asks.find((q) => q.id === id)!;
    expect([now.question === was.question, now.till, now.options, now.or]).toEqual([false, was.till, was.options, was.or]);
    expect(await x.s.ask("yard.do", { project: "site", do: "done", ticket: id, question: was.question, line: "да" })).toMatchObject({ ok: false, error: "changed" });
    x.need(await x.answers(id, "да"));
  });
  it("вопрос сняли, дав работу, — спросившая узнаёт и чем он заменён; сказал о вопросе другое, а спросившая молчит — через сутки слышит ведущая", async () => {
    const { x, id } = await asked();
    x.s.state.sessions = [...x.s.state.sessions, session(DB, 8)];
    await x.does(R, { ticket: id, ...ASK });
    x.need(await x.s.ask("yard.do", { project: "site", do: "task", ticket: id, title: "ничего не стирай, сделай копию" }));
    await x.run();
    expect(read(x, R)).toMatch(/Вопрос человеку «Стирать старое\?» снят[^]*ничего не стирай/);
    const own = await x.does(H, { ...ASK, title: "А журнал?" });
    x.need(await x.s.ask("yard.do", { project: "site", do: "say", ticket: own, line: "завтра посмотрю" }));
    await later(x, 2 * DAY);
    expect(read(x, R)).toContain("человек сказал «завтра посмотрю», а вопрос всё открыт");
  });
  it("команду к сроку вопроса человеку не принимают: её некому исполнить", async () => {
    const { x, id } = await asked();
    const own = await x.does(R, ASK), { to: _, ...again } = ASK;
    for (const f of [ASK, { ...ASK, ticket: id }, { ...again, ticket: own }]) expect(await x.act(R, { ...f, when: { run: "true", for: "10s", every: "1m" } })).toMatchObject({ ok: false, error: "bad_input" });
  });
});

describe("слово человека — не молчание", () => {
  it.each(["вопрос дела", "вопрос без дела", "приёмка человеком"])("%s: он сказал, а на вопрос не ответил — спросившая слышит сразу, и согласием это не станет ни в час, ни через сутки", async (kind) => {
    const x = await moored({ tags: [{ name: "db", lead: {} }] }), accept = kind === "приёмка человеком";
    await x.run();
    let id = kind === "вопрос без дела" ? "" : await x.does(R, { do: "case", title: "Чистка базы", tag: "db", ...(accept ? { ready: [PAGE] } : {}) });
    await x.run();
    if (accept) await sends(x, id);
    else id = await x.does(DB, { do: "task", ...(id ? { ticket: id } : {}), to: "human", title: "Стирать старое?", in: "2h", or: "сотру" });
    await x.run();
    x.m.read.length = 0;
    const said = x.need<{ notes?: { text: string }[] }>(await x.act(R, { do: "say", ticket: id, line: "не стирать: там отчёты", word: wrote(x, "не стирай") }));
    expect(said.notes).toEqual([expect.objectContaining({ text: expect.stringContaining(`question: ${await question(x, id)}`) })]);
    await x.run();
    expect(read(x, DB).split("там отчёты")).toHaveLength(2);
    await later(x, 3 * HOUR);
    await later(x, 2 * DAY);
    expect([read(x, DB), (await x.get(id)).state]).toEqual([expect.not.stringContaining("не возразил"), "you"]);
    x.need(await x.answers(id, "не стирай", accept ? { no: true } : {}));
    await x.run();
    expect((await x.get(id)).state).not.toBe("you");
  });
  it("его слово принесли правкой дела — вопрос в нём тоже больше не решается молчанием", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Чистка базы" });
    await x.run();
    await x.does(W, { do: "task", to: "human", title: "А журнал?", in: "1h", or: "сотру" });
    await x.does(R, { do: "task", ticket: id, to: "human", title: "Стирать?", in: "2h", or: "сотру" });
    await x.does(R, { do: "edit", ticket: id, gist: "кроме отчётов", line: "отчёты не трогать", word: wrote(x, "отчёты не трогай") });
    await later(x, 3 * HOUR);
    expect((await x.get(id)).state).toBe("you");
    // и тогда, когда тем же словом переписали сам вопрос: номер у него новый, а молчание прежнее
    const q = await question(x, id);
    await x.does(R, { do: "task", ticket: id, to: "human", title: "А копии?", in: "2h", or: "сотру" });
    await x.does(R, { do: "edit", ticket: id, title: "Чистка копий", line: "копии тоже", word: wrote(x, "копии тоже не трогай") });
    await later(x, 3 * HOUR);
    expect([(await x.get(id)).state, (await question(x, id)) > q]).toEqual(["you", true]);
  });
});

// чьё: девятый круг совета — слова человека помнил вопрос, а вопрос задают заново: через сутки молчание становилось согласием. Нашли все три модели, шестью путями
describe("человек высказался и не ответил — это помнит дело, сколько бы раз и о чём ни спросили снова", () => {
  const SAY = "не принимаю: слишком яркая", ACC = { text: "вид принят", ask: "human", code: true };
  const says = async (x: Site, id: string) => { x.need(await x.s.ask("yard.do", { project: "site", do: "say", ticket: id, line: SAY })); await x.run(); };
  const hands = async (x: Site, id: string, n = 1) => { await x.does(W, { do: "done", ticket: id, line: "готово", links: [`team/site#${n}`] }); await x.run(); };
  /** прошло двое суток: молчание ответило бы ещё в первые */
  const days = async (x: Site) => { for (let i = 0; i < 3; i++) await later(x, DAY + MIN); };
  it.each<[string, (x: Site, id: string) => Promise<unknown>]>([
    ["назвали ещё одну правку", (x, id) => x.does(W, { do: "say", ticket: id, line: "и ещё одна", links: ["team/site#2"] })],
    ["слитый запрос сам назвал дело", (x, id) => pr(x.s.env, x.outside, x.s.fleet, "site", { pr: "team/site#2", outcome: "merged", body: `Закрывает: ${id}`, by: "rev" } as Parameters<typeof pr>[4], "t2")],
    ["строку дела переписали", (x, id) => x.does(R, { do: "edit", ticket: id, ready: [{ ...ACC, text: "вид принят владельцем" }] })],
    ["строку сменило определение", (x) => apply(x, { ready: [{ ...ACC, text: "видел человек" }] })],
    ["заголовок сменили", (x, id) => x.does(R, { do: "edit", ticket: id, title: "Кнопка бледная" })],
    ["ведущая велела доделать", async (x, id) => { await x.does(R, { do: "task", ticket: id, title: "сделай бледнее" }); await x.run(); await hands(x, id); }],
    ["влили дубль", async (x, id) => { await x.does(R, { do: "drop", ticket: await x.does(R, { do: "case", title: "Кнопка режет глаз", in: "9h" }), into: id, line: "одно и то же" }); await x.run(); await hands(x, id); }],
  ])("%s: спросили снова, он молчит — не принято; слова его видны у нового вопроса, ведущая о них слышит, а «да» решает", async (what, again) => {
    const all = what.includes("определение"), x = await moored(all ? { ready: [ACC] } : {}), id = await x.does(R, { do: "case", title: "Кнопка", ...(all ? {} : { ready: [ACC] }) });
    await x.run();
    await hands(x, id);
    const q = await question(x, id);
    await says(x, id);
    await again(x, id);
    await x.run();
    expect([await question(x, id) > q, (await x.get(id)).tasks.at(-1)]).toEqual([true, expect.objectContaining({ kind: "ask", line: SAY })]);
    x.m.read.length = 0;
    await days(x);
    expect([(await x.get(id)).state, read(x, R)]).toEqual(["you", expect.stringContaining(`а сказал: ${SAY}`)]);
    for (const { question: k } of (await x.page()).asks.filter((a) => a.id === id)) x.need(await x.answers(id, "теперь хорошо", { question: k }));
    await x.run();
    // решил — и прежние слова больше не в счёт: строке, что осталась, хватит молчания
    await days(x);
    expect((await x.get(id)).end).toBe("done");
  });
  it("заголовок «переписали» на тот же самый: ничего не изменилось — вопрос, номер и хронология прежние", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Кнопка", ready: [PAGE] });
    await x.run();
    await sends(x, id);
    await says(x, id);
    const was = await x.get(id);
    expect(x.need<{ notes?: { sign: string }[] }>(await x.act(R, { do: "edit", ticket: id, title: "Кнопка", ready: [PAGE] })).notes).toEqual([expect.objectContaining({ sign: "уже так" })]);
    await x.run();
    expect(await x.get(id)).toEqual(was);
    // а сказанное при этом — не пропадает
    await x.does(R, { do: "edit", ticket: id, title: "Кнопка", line: "решаем завтра" });
    await x.run();
    expect([await question(x, id), (await x.get(id)).lines.at(-1)!.text]).toEqual([was.tasks.at(-1)!.question, "решаем завтра"]);
    await days(x);
    expect((await x.get(id)).state).toBe("you");
  });
  it.each(["без дела", "в деле"])("вопрос %s: он сказал, а не ответил; спросили снова со сроком — срока нет, и спросившая это знает; прежние слова и варианты у нового вопроса", async (kind) => {
    const x = await moored(), ASK = { do: "task", to: "human", title: "Какой заказ первым?", options: ["17", "18"], in: "2h", or: "17" }, own = kind === "без дела", first = own ? undefined : await x.does(R, { do: "case", title: "Отгрузка" });
    await x.run();
    const id = await x.does(R, { ...ASK, ...(first ? { ticket: first } : {}) });
    x.need(await x.s.ask("yard.do", { project: "site", do: "say", ticket: id, line: "ни один: склад закрыт" }));
    x.need(await x.s.ask("yard.do", { project: "site", do: "say", ticket: id, line: "и завтра тоже" }));
    const said = x.need<{ notes?: { sign: string; text: string }[] }>(await x.act(R, { do: "task", to: "human", ticket: id, title: "А послезавтра?", in: "1h", or: "17" }));
    expect(said.notes).toEqual([expect.objectContaining({ sign: "срока нет", text: expect.stringContaining("ни один: склад закрыт · и завтра тоже") })]);
    const now = (await x.page()).asks.find((a) => a.id === id)!;
    expect([now.text, now.options, now.or, now.till]).toEqual(["Какой заказ первым? А послезавтра?", ["17", "18"], undefined, undefined]);
    await days(x);
    expect((await x.get(id)).state).toBe("you");
    x.need(await x.answers(id, "18"));
    await x.run();
    expect((await x.get(id)).tasks.findLast((t) => t.kind === "ask")).toMatchObject({ end: "done", line: "18", who: YURI });
  });
  // чьё: своя вычитка 1 янв. 2027
  it("возразил о готовом, а ответил на другой вопрос: возражение это не снимает — молчание приёмки не решит, а «да» о готовом решает", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Кнопка", ready: [PAGE] });
    await x.run();
    await sends(x, id);
    await says(x, id);
    await x.does(R, { do: "task", ticket: id, to: "human", title: "17 или 18?", in: "2h", or: "17" });
    x.need(await x.answers(id, "18"));
    await x.run();
    await days(x);
    expect([(await x.get(id)).state, (await x.get(id)).tasks.at(-1)!.line]).toEqual(["you", SAY]);
    x.need(await x.answers(id, "да"));
    await x.run();
    expect((await x.get(id)).end).toBe("done");
  });
  it("писал о вопросе, который в этот миг переписывали: слова всё равно о нём — молчание нового не решит, а спросившая их слышит", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Кнопка", ready: [PAGE] });
    await x.run();
    await sends(x, id);
    await x.does(R, { do: "edit", ticket: id, title: "Кнопка бледная" });
    expect((await x.page()).asks).toEqual([]);
    await says(x, id);
    await days(x);
    expect([(await x.get(id)).state, (await x.get(id)).tasks.at(-1)!.line, read(x, R)]).toEqual(["you", SAY, expect.stringContaining("сняли; зададут снова")]);
  });
  // чьё: десятый круг совета — «да» об одной строке стирало возражение о другой
  const WORDS = { text: "тексты приняты", ask: "human" };
  it.each([["вторая строка ждёт своей очереди", [PAGE, WORDS], {}], ["строку о другом поставили раньше", [PAGE], { ready: [WORDS, PAGE] }], ["прибавили замысел", [PAGE], { ready: [{ ...WORDS, plan: true }, PAGE] }]])("возразил о готовом, а «да» сказал о другом — %s: о прочих строках его молчание не согласие, пока не ответит на каждую", async (_what, ready, later_) => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Страница", ready });
    await x.run();
    await sends(x, id);
    await says(x, id);
    if (Object.keys(later_).length) await x.does(R, { do: "edit", ticket: id, title: "Страница иначе", ...later_ });
    await x.run();
    expect((await x.page()).asks.find((a) => a.id === id)).toMatchObject({ said: SAY });
    x.need(await x.answers(id, "это хорошо"));
    await x.run();
    await days(x);
    expect(await x.get(id)).toMatchObject({ state: "you", tasks: expect.arrayContaining([expect.objectContaining({ kind: "ask", line: SAY })]) });
    x.need(await x.answers(id, "и это"));
    await x.run();
    expect((await x.get(id)).end).toBe("done");
  });
  // чьё: своя вычитка 1 янв. 2027
  it("одну строку приняли молчанием, а о второй он возразил: молчанием принятую спрашивают снова — к которой из них возражение, неизвестно", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Страница", ready: [PAGE, WORDS] });
    await x.run();
    await sends(x, id);
    await later(x, DAY + MIN);
    expect((await x.get(id)).ready.map((l) => l.word)).toEqual(["yes", undefined]);
    await says(x, id);
    x.need(await x.answers(id, "тексты хорошие"));
    await x.run();
    await days(x);
    expect((await x.page()).asks.map((a) => [a.text, a.said])).toEqual([[PAGE.text, SAY]]);
    x.need(await x.answers(id, "да"));
    await x.run();
    expect((await x.get(id)).end).toBe("done");
  });
  it("сказал слово на вопрос ведущей, а она решила сама: приёмку его слово не запирает; дело сняли — сказанное потом «спросят снова» не обещает", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Кнопка", ready: [PAGE] });
    await x.run();
    await x.does(R, { do: "task", ticket: id, to: "human", title: "Синяя или красная?", in: "5h", or: "синяя" });
    x.need(await x.s.ask("yard.do", { project: "site", do: "say", ticket: id, line: "гляну вечером" }));
    await x.does(R, { do: "task", ticket: id, title: "делай синюю" });
    await x.run();
    await sends(x, id);
    await days(x);
    expect((await x.get(id)).end).toBe("done");
    const gone = await x.does(R, { do: "case", title: "Рамка", ready: [PAGE] });
    await x.run();
    await x.does(`${gone}@laptop`, { do: "done", ticket: gone, line: "готово", links: [] });
    await x.run();
    await x.does(R, { do: "drop", ticket: gone, line: "не нужна" });
    expect(x.need<{ notes?: { sign: string }[] }>(await x.s.ask("yard.do", { project: "site", do: "say", ticket: gone, line: "и не надо" })).notes?.map((n) => n.sign)).not.toContain("вопрос открыт");
  });
  it("вопрос без дела спросили снова: суть его с карточки не пропадает", async () => {
    const x = await moored(), id = await x.does(R, { do: "task", to: "human", title: "Выпуск", gist: "Какую версию выложить?", options: ["1", "2"], in: "3h", or: "прежнюю" });
    await x.does(R, { do: "task", to: "human", ticket: id, title: "Нужно сегодня", in: "2h", or: "прежнюю" });
    expect((await x.page()).asks).toEqual([expect.objectContaining({ text: "Какую версию выложить? Нужно сегодня", options: ["1", "2"] })]);
  });
  it.each(["ведущая", "другая"])("он говорил о дубле, да не ответил, а в основном ему открыт вопрос: срока у того больше нет, и спросившая — %s — это знает", async (who) => {
    const x = await moored({}, [session(H, 6)]), asks = { do: "task", to: "human", in: "5h", or: "сниму" }, main = await x.does(R, { do: "case", title: "Дверь" }), dup = await x.does(who === "другая" ? H : R, { do: "case", title: "Дверь скрипит" });
    await x.run();
    await x.does(R, { ...asks, ticket: dup, title: "Снять дверь?" });
    x.need(await x.s.ask("yard.do", { project: "site", do: "say", ticket: dup, line: "дверь не снимать" }));
    await x.does(R, { ...asks, ticket: main, title: "Снять петли?" });
    await x.run();
    x.m.read.length = 0;
    const notes = x.need<{ notes?: { text: string }[] }>(who === "ведущая" ? await x.act(R, { do: "drop", ticket: dup, into: main, line: "одно" }) : await x.s.ask("yard.do", { project: "site", do: "drop", ticket: dup, into: main, line: "одно" })).notes?.map((n) => n.text).join() ?? "";
    await later(x, 6 * HOUR);
    await days(x);
    expect([(await x.get(main)).state, `${notes}${read(x, R)}`]).toEqual(["you", expect.stringMatching(/«дверь не снимать» и не ответил, поэтому и вопрос «Снять петли\?»/)]);
  });
  it("он говорил о дубле, да не ответил: дубль слили — не ответил он и основному", async () => {
    const x = await moored(), main = await x.does(R, { do: "case", title: "Кнопка", ready: [PAGE] }), dup = await x.does(R, { do: "case", title: "Кнопка яркая", ready: [PAGE] });
    await x.run();
    await x.does(`${dup}@laptop`, { do: "done", ticket: dup, line: "готово", links: [] });
    await x.run();
    await says(x, dup);
    await x.does(R, { do: "drop", ticket: dup, into: main, line: "одно и то же" });
    await x.run();
    await sends(x, main);
    await days(x);
    expect([(await x.get(main)).state, (await x.get(main)).tasks.at(-1)!.line]).toEqual(["you", SAY]);
  });
});

describe("«да» и готовность — о нынешних условиях", () => {
  const N = { text: "число в цели", ask: "number:loops" }, CHECK = { text: "чисто", ask: "check:lint" };
  const def = (o: { goal?: string; run?: string } = {}) => ({ numbers: { loops: number({ tag: "project", goal: o.goal ?? "= 0", check: { at: "@laptop", run: "loops", for: "30s" } }) }, checks: { lint: { title: "Чисто", at: "@laptop", run: o.run ?? "lint", for: "30s" } } });
  const AT = { place: "system/web" }, GOAL = { tags: [{ name: "fight", place: "system/fight" }, { name: "web", place: "system/web" }] };
  /** Дело под присмотром: сдано, проверка и число — «да». */
  const watched = async () => {
    const x = await moored({ ...def(), ...GOAL });
    x.says.set("lint", () => "ok"); x.says.set("bad", () => "1!упала"); x.says.set("loops", () => "0");
    const id = await x.does(R, { do: "case", title: "Вход сломан", tag: "fight", ...AT, ready: [CHECK, N] });
    await x.run();
    await sends(x, id);
    await later(x, 61 * MIN);
    expect((await x.get(id)).state).toBe("watch");
    return { x, id };
  };
  it.each([
    ["строку проекта", { ...def(), ...GOAL, ready: [PAGE] }],
    ["строку замысла", { ...def(), ...GOAL, ready: [PLAN] }],
    ["строку цели", { ...def(), tags: [{ ...GOAL.tags[0]!, ready: [PAGE] }, GOAL.tags[1]!] }],
    ["строку места", { ...def(), tags: [GOAL.tags[0]!, { ...GOAL.tags[1]!, ready: [PAGE] }] }],
  ])("определение добавило %s: дело под присмотром без ответа на неё не кончится", async (_what, next) => {
    const { x, id } = await watched(), plan = _what === "строку замысла", line = async () => (await x.get(id)).ready.find((l) => l.ask === "human")?.word;
    await apply(x, next);
    expect([(await x.get(id)).state, await line()]).toEqual(["you", undefined]);
    // молчание принимает готовое, но не замысел
    await later(x, 2 * DAY);
    expect(await line()).toBe(plan ? undefined : "yes");
    if (plan) x.need(await x.answers(id, "можно"));
    await x.run();
    await later(x, 4 * DAY);
    expect((await x.get(id)).end).toBe("done");
  });
  it.each([["команду проверки", def({ run: "bad" }), CHECK.ask, "no"], ["цель числа", def({ goal: ">= 5" }), N.ask, "early"]])("у того же имени сменили %s: прежнее «да» не действует — спросят заново", async (_what, next, ask, word) => {
    const { x, id } = await watched();
    await apply(x, { ...next, ...GOAL });
    await later(x, 61 * MIN);
    const c = await x.get(id);
    expect([c.ready.find((l) => l.ask === ask)?.word, c.state]).toEqual([word, expect.not.stringMatching(/watch|over/)]);
  });
  it("команду сменили, пока прежняя ещё отвечала или шла приёмка за нею: её «да» не о новой", async () => {
    const x = await moored(def()), id = await x.does(R, { do: "case", title: "Сдача", ready: [CHECK, CLEAN] });
    x.says.set("lint", () => "ok"); x.says.set("bad", () => "1!упала");
    await x.run();
    x.late.set("shell.run", async () => { x.late.clear(); x.repo.files[FILE] = JSON.stringify({ project: "site", ...def({ run: "bad" }) }); x.repo.sha += "+"; x.need(await x.apply()); });
    await sends(x, id);
    expect((await x.get(id)).ready[0]).toMatchObject({ word: "no", note: expect.stringContaining("упала") });
  });
  it("определение сменилось, пока проход писал: решённое по прежнему не ложится", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Выпуск" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "сдала", links: [] });
    cut.before = async () => { x.repo.files[FILE] = JSON.stringify({ project: "site", ready: [PAGE] }); x.repo.sha = "c2"; x.need(await x.apply()); };
    await pass(placeOf(x.s.env, x.outside, x.s.fleet, "site"));
    await x.run();
    expect((await x.get(id)).state).toBe("you");
  });
  it("одно условие у проекта и у дела, а строгость разная: замысел принимают словом, сделанное — после, и обе строки видны", async () => {
    const x = await moored({ ready: [{ text: PLAN.text, ask: "human" }] }), id = await x.does(R, { do: "case", title: "Запуск", ready: [PLAN] });
    await x.run();
    await sends(x, id);
    await later(x, 2 * DAY);
    expect(await x.get(id)).toMatchObject({ state: "you", stage: "plan", ready: [{ text: PLAN.text, plan: true }, { text: PLAN.text }] });
    x.need(await x.answers(id, "можно"));
    await x.run();
    await sends(x, id);
    expect(await x.get(id)).toMatchObject({ state: "you", stage: "judge" });
  });
  it.each(["правкой", "словом"])("правку дела сменили %s: сказанное о прежней не действует, и летящий ответ о ней — тоже", async (how) => {
    const x = await moored({ pace: { rounds: 1 }, ready: [{ text: "правка слита", ask: "pr" }] }), id = await x.does(R, { do: "case", title: "Столб" }), closed = (merged: boolean) => () => ({ state: "closed", merged, merged_at: new Date().toISOString(), closed_at: new Date().toISOString() });
    x.prs.set(1, closed(false)); x.prs.set(2, closed(true));
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#1"] });
    await x.run();
    expect((await x.get(id)).state).toBe("stuck");
    await x.does(R, { do: how === "правкой" ? "edit" : "task", ticket: id, ...(how === "правкой" ? { links: ["team/site#2"] } : { title: "новым запросом" }) });
    await x.run();
    if (how === "словом") { await x.does(W, { do: "done", ticket: id, line: "вот", links: ["team/site#2"] }); await x.run(); }
    expect((await x.get(id)).end).toBe("done");
  });
  // чьё: случайная проба 1 янв. 2027 — ведущая переписала «готово» по увиденному, и строка о коде, которой ей не показали, исчезла
  it("строка о коде видна и раньше, чем названа правка, — переписывая «готово», её не потеряют; кончено без правки — её и нет", async () => {
    const CODE = { text: "правка слита", ask: "pr", code: true }, x = await moored({ ready: [{ ...CLEAN, code: true }] }), id = await x.does(R, { do: "case", title: "Столб", ready: [PAGE, CODE] });
    await x.run();
    const { ready } = await x.get(id);
    expect(ready).toEqual([PAGE, CODE]);
    await x.does(R, { do: "edit", ticket: id, ready: ready.filter((l) => l.ask !== "human") });
    expect((await x.get(id)).ready).toEqual([CODE]);
    await x.run();
    await sends(x, id);
    expect(await x.get(id)).toMatchObject({ end: "done", ready: [] });
  });
  // чьё: восьмой круг совета — «да» о прежней правке засчитывали новой: семь мест, один вопрос «о каком наборе правок»
  const CHECKS = { checks: { lint: { title: "Чисто", at: "@laptop", run: "lint", for: "30s" } } };
  const LINT = { text: "каждая правка проверена", ask: "check:lint", code: true as const }, EDIT = ["team/site@abcdef0", "team/site@abcdef1"];
  it.each([
    ["правку добавили, пока проверка отвечала", [LINT], async (x: Site, id: string) => { x.late.set("shell.run", async () => { x.late.clear(); x.says.set("lint", () => "1!упала"); await x.does(R, { do: "say", ticket: id, links: [EDIT[1]] }); }); await x.does(W, { do: "done", ticket: id, line: "готово", links: [EDIT[0]] }); }],
    ["правку назвала приёмщица в своей сдаче", [LINT, CLEAN], async (x: Site, id: string) => { await x.does(W, { do: "done", ticket: id, line: "готово", links: [EDIT[0]] }); await x.run(); x.says.set("lint", () => "1!упала"); await x.does(J, { do: "done", ticket: id, line: "чисто", links: [EDIT[1]] }); }],
    ["правку сменили, пока шла приёмка другой строки", [LINT, CLEAN], async (x: Site, id: string) => { await x.does(W, { do: "done", ticket: id, line: "готово", links: [EDIT[0]] }); await x.run(); x.says.set("lint", () => "1!упала"); await x.does(R, { do: "edit", ticket: id, links: [EDIT[1]] }); await x.run(); await x.does(J, { do: "done", ticket: id, line: "чисто" }); }],
    ["строка стала о коде, когда её уже приняли", [{ text: LINT.text, ask: LINT.ask }, CLEAN], async (x: Site, id: string) => { await x.does(W, { do: "done", ticket: id, line: "готово", links: [EDIT[0]] }); await x.run(); x.says.set("lint", () => "1!упала"); await x.does(R, { do: "say", ticket: id, links: [EDIT[1]] }); await x.run(); await apply(x, { ...CHECKS, ready: [LINT, CLEAN] }); await x.does(J, { do: "done", ticket: id, line: "чисто" }); }],
    ["та же строка была и замыслом", [{ text: LINT.text, ask: LINT.ask, plan: true }, LINT, CLEAN], async (x: Site, id: string) => { await sends(x, id); await x.does(W, { do: "done", ticket: id, line: "готово", links: [EDIT[0]] }); await x.run(); x.says.set("lint", () => "1!упала"); await x.does(R, { do: "say", ticket: id, links: [EDIT[1]] }); await x.run(); await x.does(J, { do: "done", ticket: id, line: "чисто" }); }],
  ] as [string, object[], (x: Site, id: string) => Promise<unknown>][])("%s: «да» — только о том наборе правок, о котором спросили", async (_what, ready, happens) => {
    const x = await moored({ ...CHECKS, ready });
    x.says.set("lint", () => "ok");
    const id = await x.does(R, { do: "case", title: "Выпуск" });
    await x.run();
    await happens(x, id);
    await x.run();
    await later(x, 2 * HOUR);
    const c = await x.get(id);
    expect([c.end, c.ready.find((l) => l.ask === LINT.ask && !l.plan)?.word]).toEqual([undefined, "no"]);
  });
  it.each([["code", { ask: "session", code: true }], ["ask: pr", { ask: "pr" }]])("замысел и правка в одной строке (%s) — отказ и у дела, и у определения: замысел принимают раньше, чем она есть", async (what, o) => {
    const both = { text: "без блокеров", plan: true, ...o }, x = await moored(), why = expect.stringContaining(`plan и ${what} вместе не бывают`);
    expect(await x.act(R, { do: "case", title: "Выпуск", ready: [both] })).toMatchObject({ ok: false, error: "bad_input", why });
    x.repo.files[FILE] = JSON.stringify({ project: "site", ready: [both] });
    expect(await x.apply()).toMatchObject({ ok: false, error: "bad_yard", why });
  });
  it("человек держит карточку приёмки кода, а правку добавили: вопрос уже другой — прежнее «да» не принято, новое закрывает дело", async () => {
    const x = await moored({ ready: [{ ...PAGE, code: true }] }), id = await x.does(R, { do: "case", title: "Выпуск" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "готово", links: [EDIT[0]] });
    await x.run();
    const q = await question(x, id);
    await x.does(R, { do: "say", ticket: id, links: [EDIT[1]] });
    for (const moment of ["до прохода", "после"]) { expect(await x.s.ask("yard.do", { project: "site", do: "done", ticket: id, question: q, line: "да первой" }), moment).toMatchObject({ ok: false, error: "changed" }); await x.run(); }
    expect(await question(x, id)).not.toBe(q);
    x.need(await x.answers(id, "да обеим"));
    await x.run();
    expect((await x.get(id)).end).toBe("done");
  });
  it.each([["одну слитую", ["team/site#7"], "yes"], ["одну закрытую", ["team/site#8"], "no"], ["ни одной", [], "no"]] as const)("правок было две, оставили %s: прежнее «да» о двух не в счёт — ответ о том, что осталось", async (_what, links, word) => {
    const x = await moored({ ready: [{ text: "правка слита", ask: "pr" }, CLEAN] }), id = await x.does(R, { do: "case", title: "Выпуск" }), at = new Date().toISOString();
    for (const n of [7, 8]) x.prs.set(n, () => ({ state: "closed", merged: n === 7, merged_at: n === 7 ? at : null, closed_at: at }));
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7", "team/site#8"] });
    await x.run();
    expect((await x.get(id)).who).toBe(J);
    await x.does(R, { do: "edit", ticket: id, links: [...links] });
    await x.run();
    // о каждой правке известно своё: что осталось, о том и ответ, спрашивать GitHub снова незачем
    expect((await x.get(id)).ready[0]!.word).toBe(links.length ? word : undefined);
    await x.does(J, { do: "done", ticket: id, line: "чисто" });
    await x.run();
    expect([(await x.get(id)).ready[0]!.word, (await x.get(id)).end]).toEqual([word, word === "yes" ? "done" : undefined]);
  });
  it("правок в деле прибавляется с каждым кругом, а приёмщица и счёт кругов — те же: третье «нет» — ведущей", async () => {
    const x = await moored({ ready: [{ ...CLEAN, code: true }] }), id = await x.does(R, { do: "case", title: "Выпуск" });
    await x.run();
    for (let i = 0; i < 3; i++) {
      await x.does(W, { do: "done", ticket: id, line: `правка ${i}`, links: [`team/site@abcdef${i}`] });
      await x.run();
      expect((await x.get(id)).who).toBe(J);
      await x.does(J, { do: "done", ticket: id, no: true, line: `криво ${i}` });
      await x.run();
    }
    expect([(await x.get(id)).state, read(x, J)]).toEqual(["stuck", expect.stringMatching(/«нет»: криво 1\. С тех пор назвали другую правку/)]);
  });
  it("одна весть о двух запросах: слили один — «нет» о втором осталось; «нет» цело, хотя набор правок сменился", async () => {
    const x = await moored({ hook: "ci", ready: [CLEAN, { text: "правка слита", ask: "pr" }] }), id = await x.does(R, { do: "case", title: "Выпуск" }), url = x.need<{ url: string }>(await x.s.ask("hook.url", { project: "site", name: "ci" })).url;
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7", "team/site#8"] });
    await x.run();
    expect((await hook(x.s, url, { text: "сборка красная", links: ["team/site#7", "team/site#8"] })).ok).toBe(true);
    await pr(x.s.env, x.outside, x.s.fleet, "site", { repo: "team/site", pr: "team/site#7", outcome: "merged", text: "", by: "rev" } as Parameters<typeof pr>[4], "t7");
    await x.does(R, { do: "edit", ticket: id, links: ["team/site#8", "team/site#9"] });
    await x.run();
    x.m.read.length = 0;
    await x.does(J, { do: "done", ticket: id });
    await x.run();
    expect([read(x, W).includes("team/site#8: сборка красная"), read(x, W).includes("team/site#7:")]).toEqual([true, false]);
  });
  it("в словах ревью об одной правке названа другая, и ту слили: сказанное о первой цело", async () => {
    const x = await moored({ ready: [CLEAN, { text: "правка слита", ask: "pr" }] }), id = await x.does(R, { do: "case", title: "Правки" }), event = (n: number, outcome: string, text = "") => pr(x.s.env, x.outside, x.s.fleet, "site", { repo: "team/site", pr: `team/site#${n}`, outcome, text, by: "rev" } as Parameters<typeof pr>[4], `t${n}${outcome}`);
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#71", "team/site#7"] });
    await x.run();
    await event(71, "changes", "нужны измерения, как в team/site#7: там они есть");
    await event(7, "merged");
    x.m.read.length = 0;
    await x.does(J, { do: "done", ticket: id });
    await x.run();
    expect(read(x, W)).toContain("нужны измерения");
  });
});
